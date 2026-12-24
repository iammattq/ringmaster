// T910: the tool guard refuses a hand write of the board's press record (presses.json, T908), of the unreadable copy the
// board puts beside it and of its temporary file, by the PM or a member, as it does bell.jsonl's. They are the board's
// only directly in a project's state folder (paths.mjs stateFor): a file of that name anywhere else is no one's record.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CORE, repo, env, PM, dir, state } from "./helpers/harness";
import { RECORDS_BY_HAND, REPAIR, editsBoardFile, writesCards, writesPresses, writesRecords } from "../core/tool-guard.mjs";
import { writeJson } from "../core/queue-lib.mjs";

const call = (tool_name: string, tool_input: Record<string, unknown>, extra: Record<string, string> = PM, cwd = repo) => {
  const out = execFileSync("node", [CORE + "/tool-guard.mjs"], { input: JSON.stringify({ hook_event_name: "PreToolUse", tool_name, tool_input, cwd }), env: env({ RINGMASTER_PC: "pc", ...extra }), encoding: "utf8" });
  return out ? (JSON.parse(out).hookSpecificOutput.permissionDecisionReason as string) : "";
};
const MEMBER = { RINGMASTER_SLOT: "eng1" };
const FILES = ["presses.json", "presses.json.unreadable", "presses.json.41273.tmp"];

// this project's state folder, another project's, and where the session is
const ST = "/st/own", ROOT = "/st/all", CWD = "/r";
const refused = (c: string, cwd = CWD) => writesPresses(c, ST, cwd, ROOT);

const writes = (d: string, f: string) => [
  `echo x > ${d}/${f}`,
  `echo x >> ${d}/${f}`,
  `echo x>|${d}/${f}`,
  `cat /tmp/f >> "${d}/${f}" /dev/null`,
  `echo x | tee -a ${d}/${f}`,
  `cp /tmp/forged ${d}/${f}`,
  `cp /tmp/${f} ${d}/`,
  `cp -t ${d} /tmp/${f}`,
  `mv /tmp/forged ${d}/${f}`,
  `mv ${d}/${f} /tmp/x`,
  `mv ${d}/*.json* /tmp/x`,
  `mv ${d}/* /tmp/x`,
  `mv ${d}/{a.log,presses.json*} /tmp/x`,
  `mv ${d}/$f /tmp/x`,
  `mv ${d} /tmp/x`,
  `mv /tmp/${f} ${d}/`,
  `mv /tmp/${f} ${d}`,
  `mv -t ${d} /tmp/${f}`,
  `mv /tmp/presses* ${d}/`,
  `sed -i 's/a/b/' ${d}/${f}`,
  `rm ${d}/${f}`,
  `rm -f x ${d}/${f}`,
  `truncate -s0 ${d}/${f}`,
  `ln -sf /tmp/x ${d}/${f}`,
  // a wildcard or braces that can be the file
  `rm ${d}/presses.json*`,
  `rm ${d}/*`,
  `rm ${d}/press?s.json`,
  `rm ${d}/{presses,x}.json`,
  `rm ${d}/presses.json.?????.tmp ${d}/${f}`,
  `S=${d}; rm "$S"/presses.json*`,
  `install /tmp/${f} ${d}/`,
  `install -t ${d} /tmp/${f}`,
  `install -t${d} /tmp/${f}`,
  `install -Dt${d} -m644 /tmp/${f}`,
  `install -oroot -t ${d} /tmp/${f}`,
  `install --target-directory=${d} /tmp/${f}`,
  `ln -sf /tmp/${f} ${d}/`,
  `ln -sft${d} /tmp/${f}`,
  `R=${path.dirname(d)}; cp /tmp/${f} "$R/${path.basename(d)}/"`,
  `R=${path.dirname(d)}; cp /tmp/${f} $R/${path.basename(d)}`,
  `cd ${path.dirname(d)} && (cd /tmp) && cd ${path.basename(d)} && rm ${f}`,
  `bash -c 'rm ${d}/${f}'`,
  `x=$(rm ${d}/${f})`,
  `node -e "require('fs').writeFileSync('${d}/${f}', x)"`,
  `node -e "require('fs').unlinkSync('${d}/${f}')"`,
  `python3 -c "open('${d}/${f}', 'w').write(x)"`,
  // after a cd into the folder, or on the way to it
  `cd ${d} && echo x > ${f}`,
  `cd "${d}" && rm ./${f}`,
  `cd ${path.dirname(d)} && rm ${path.basename(d)}/${f}`,
  `cd ${path.dirname(d)} && cd ${path.basename(d)} && rm ${f}`,
  `cd / && cd ${path.dirname(d).slice(1)} && cd ${path.basename(d)} && rm ${f}`,
  `(cd /tmp/a); cd ${path.relative(CWD, d)} && rm ${f}`,
  `cd ${d} && cp /tmp/${f} .`,
  `cd ${d} && mv *.json /tmp/x`,
  // through a variable: it may be the folder
  `S=${d}; echo x > "$S/${f}"`,
  `S=${d}; cd $S && rm ${f}`,
  `S=${d}; cp /tmp/${f} "$S/"`,
  `S=${d}; cp /tmp/${f} $S`,
  `S=${d}; mv /tmp/${f} "$S/"`,
  `S=${d}; cd $S && cp /tmp/${f} .`,
];
const reads = (d: string, f: string) => [
  `cat ${d}/${f}`,
  `jq . ${d}/${f} > /tmp/out.json`,
  `cp ${d}/${f} /tmp/x`,
  `cp ${d}/${f} /tmp/${f}`,
  `cp ${d}/${f} "$S/"`,
  `rm ${d}/*.log`,
  // a move of files that can't be the record
  `mv ${d}/*.log /tmp/x`,
  `mv ${d}/pm-*.{log,pid} ${d}/old/`,
  `cd ${d} && mv *.log /tmp/`,
  `install -oroot /tmp/a.json ${d}/a.json`,
  `mv /tmp/a.json ${d}/`,
  `cp /tmp/a.json ${d}/`,
  `cat ${d}/${f} 2>&1 | tee /tmp/o`,
  `cd ${d} && cat ${f}`,
  `cd ${d} && cp ${f} /tmp/x`,
  `grep rm ${d}/${f}`,
  `git commit -qm "T910: never rm ${d}/${f}"`,
  // the folder's other files are not this record
  `rm ${d}/t230-${f}`,
  `echo x > ${d}/agents.jsonl`,
];
const elsewhere = (f: string) => [
  `echo x > /tmp/${f}`,
  `rm /tmp/st/${f}`,
  `echo x > ${f}`,
  `cp x board/e2e/fixture/${f}`,
  `echo x > private/${f}`,
  `echo x > ~/other/${f}`,
  `git mv board/e2e/t230-${f} board/e2e/t339-${f}`,
  `rm board/e2e/t230-${f}`,
  `rm test/fixtures/presses*`,
  `rm test/*/${f}`,
  `cp /tmp/${f} "$S/kept.json"`,
  `mv *.json "$S/"`,
  // a wildcard in a folder that can't be resolved: nothing says it is the record
  `rm -f $S/rec/*`,
  `mv $S/A/* $R/armA/`,
  `cd $S && rm *.json`,
  `echo x > /tmp/t230-${f}`,
  `node -e "require('fs').writeFileSync('test/fixtures/${f}', x)"`,
  // a folder that only shares the state folder's name, or lies deeper in it
  `mv /tmp/own /tmp/x`,
  `cp -r /tmp/a /tmp/own/`,
  `echo x > ${ST}/captures/${f}`,
  `cd ${ST}/captures && rm ${f}`,
];

describe("T910: hand writes to the board's press record", () => {
  it("the temporary file's name is the one the board's writer uses", () => {
    const at = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-test-")), real = fs.renameSync;
    let tmp = "";
    fs.renameSync = ((a: string, b: string) => { tmp = a; real(a, b); }) as typeof fs.renameSync;
    try { writeJson(at + "/presses.json", { presses: [] }); } finally { fs.renameSync = real; fs.rmSync(at, { recursive: true, force: true }); }
    expect(path.basename(tmp)).toMatch(/^presses\.json\.\d+\.tmp$/);
    expect(refused(`rm ${ST}/${path.basename(tmp)}`)).toBe(true);
  });

  it("refuses each shell write in this project's state folder and another's; reads and a copy out pass", () => {
    for (const f of FILES) for (const d of [ST, `${ROOT}/other`]) {
      for (const c of writes(d, f)) expect(refused(c), c).toBe(true);
      for (const c of reads(d, f)) expect(refused(c), c).toBe(false);
    }
    // with the session in the folder
    expect(refused("rm presses.json", ST)).toBe(true);
    expect(refused("cat presses.json", ST)).toBe(false);
    // a wildcard in the folder's own name
    expect(refused("cd /st/ow? && rm presses.json")).toBe(true);
    expect(refused("rm /st/{own,x}/presses.json")).toBe(true);
    expect(refused("cp /tmp/presses.json /st/o*/")).toBe(true);
    expect(refused("cd /tmp/ow? && rm presses.json")).toBe(false);
    // the temporary file's number has any length
    for (const n of ["1", "41273", "4194304"]) expect(refused(`rm /st/own/presses.json.${"?".repeat(n.length)}.tmp`), n).toBe(true);
    expect(refused("rm /st/own/presses.json.*.bak")).toBe(false);
  });

  it("a word of many wildcards is answered at once", () => {
    const at = performance.now();
    refused(`rm /st/${"*".repeat(200)}x/presses.json ${"*a".repeat(200)}x /st/own/${"*s".repeat(100)}y`);
    // and of many braces, against a folder's name that nearly fits
    const root = `${dir}/all`;
    fs.mkdirSync(`${root}/${"a".repeat(60)}`, { recursive: true });
    for (const many of ["{a,aa}".repeat(40) + "x", "{,}".repeat(300) + "x", "{*,a}".repeat(100) + "x", "{".repeat(900)])
      writesPresses(`rm ${root}/${many}/presses.json; mv ${root}/${many} /tmp/x; rm -rf ${root}/${many}`, ST, CWD, root);
    expect(performance.now() - at).toBeLessThan(1000);
    expect(writesPresses(`rm ${root}/${"{a,aa}".repeat(40)}/presses.json`, ST, CWD, root)).toBe(true);
    expect(writesPresses(`rm ${root}/${"{a,aa}".repeat(20)}x/presses.json`, ST, CWD, root)).toBe(false);
  });

  it("the state folder itself can't be removed while it has a press record", () => {
    fs.mkdirSync(state, { recursive: true });
    const at = (c: string) => writesPresses(c, state, repo, ROOT);
    expect(at(`rm -rf ${state}`)).toBe(false);
    fs.symlinkSync(state, dir + "/link");
    for (const f of FILES) {
      fs.writeFileSync(`${state}/${f}`, "{}");
      // the folder, one above it, and a wildcard for either
      for (const c of [`rm -rf ${state}`, `rm -r ${state}/`, `cd ${dir} && rm -fr state`, `rm -rf ${dir}`, `rm -rf /`, `rm -rf ${dir}/*`, `rm -rf ${dir}/{st*,x}`, `cd ${dir} && rm -rf *`, `mv ${dir} /tmp/x`]) expect(at(c), `${f}: ${c}`).toBe(true);
      for (const c of [`rm -rf ${state}/captures`, `rm -rf ${dir}/other`, `rm -rf ${dir}/x*`, `rm -rf ${dir}/*/captures`, `rm -rf ${dir}/link`, `ls -R ${state}`]) expect(at(c), `${f}: ${c}`).toBe(false);
      fs.rmSync(`${state}/${f}`);
    }
    // another project's, under the root; a wildcard doesn't take a hidden folder
    fs.mkdirSync(dir + "/.all/p", { recursive: true });
    fs.writeFileSync(dir + "/.all/p/presses.json", "{}");
    const other = (c: string) => writesPresses(c, state, repo, dir + "/.all");
    for (const c of [`rm -rf ${dir}/.all`, `rm -rf ${dir}/.all/*`, `rm -rf ${dir}/.a*`, `rm -rf ${dir}`]) expect(other(c), c).toBe(true);
    expect(other(`rm -rf ${dir}/*`)).toBe(false);
  });

  it("a command that names its own folder (a Codex or Antigravity member's) is read from there", () => {
    fs.mkdirSync(state, { recursive: true });
    for (const [tool_input, extra] of [[{ command: "rm presses.json", workdir: state }, { RINGMASTER_CODEX_NAME: "eng1" }], [{ command: "rm presses.json", cwd: state }, { RINGMASTER_AGY_NAME: "eng1" }]] as const)
      expect(call("Bash", tool_input, { ...MEMBER, ...extra }), JSON.stringify(tool_input)).toBe(RECORDS_BY_HAND);
    expect(call("Bash", { command: "rm presses.json", workdir: repo }, { ...MEMBER, RINGMASTER_CODEX_NAME: "eng1" })).toBe("");
  });

  it("reads ~ and $HOME as the home folder", () => {
    const home = os.homedir(), root = home + "/.local/state/ringmaster";
    for (const h of ["~", "$HOME", "${HOME}"]) {
      expect(writesPresses(`rm ${h}/.local/state/ringmaster/p/presses.json`, ST, CWD, root), h).toBe(true);
      expect(writesPresses(`cp /tmp/presses.json ${h}/.local/state/ringmaster/p/`, ST, CWD, root), h).toBe(true);
      expect(writesPresses(`cd ${h}/.local/state/ringmaster/p && rm presses.json`, ST, CWD, root), h).toBe(true);
      expect(writesPresses(`rm ${h}/other/presses.json`, ST, CWD, root), h).toBe(false);
    }
    // unless the line gives HOME another value
    expect(writesPresses("HOME=/st; rm ~/own/presses.json", ST, CWD, root)).toBe(true);
  });

  it("passes the same names anywhere else, and a temporary name that isn't the board's", () => {
    for (const f of FILES) for (const c of elsewhere(f)) expect(refused(c), c).toBe(false);
    for (const f of ["presses.json.abc.tmp", "presses.json.tmp", "presses.json.12.tmp.bak", "presses.jsonl"]) {
      expect(refused(`rm ${ST}/${f}`), f).toBe(false);
      expect(refused(`echo x > ${ST}/${f}`), f).toBe(false);
    }
  });

  it("leaves the other records' and the cards' checks as they were", () => {
    for (const f of FILES) for (const c of [...writes(ST, f), ...writes("private", f)]) {
      if (/[*?{]|\$f|mv (\S*private|\/st\/own) /.test(c)) continue; // a move of the data folder, or of all in it, is theirs too
      expect(writesRecords(c, "/r/private", ST, CWD), c).toBe("");
      expect(writesCards(c, "/r/private"), c).toBe("");
    }
  });

  it("a file tool's write is the record's only in a project's state folder", () => {
    const edits = (file: string, cwd = CWD) => editsBoardFile("Write", file, cwd, "", "/r/private", ST, ROOT);
    for (const f of FILES) {
      expect(edits(`${ST}/${f}`)).toBe("records");
      expect(edits(`${ROOT}/other/${f}`)).toBe("records");
      expect(edits(f, ST)).toBe("records");
      for (const at of ["/tmp", "/r/private", "/r/test/fixtures", ROOT, `${ST}/captures`]) expect(edits(`${at}/${f}`), at).toBe("");
      expect(edits(`${ST}/t230-${f}`)).toBe("");
    }
    expect(edits(`${ST}/presses.json.abc.tmp`)).toBe("");
    expect(editsBoardFile("Read", `${ST}/presses.json`, CWD, "", "/r/private", ST, ROOT)).toBe("");
  });

  it("a file kept beside the projects' state folders can be moved", () => {
    fs.mkdirSync(dir + "/all/p", { recursive: true });
    fs.writeFileSync(dir + "/all/usage-claude.json", "{}");
    expect(writesPresses(`mv ${dir}/all/usage-claude.json /tmp/x`, state, repo, dir + "/all")).toBe(false);
    expect(writesPresses(`mv ${dir}/all/p /tmp/x`, state, repo, dir + "/all")).toBe(true);
  });

  it("a link to the state folder is the state folder", () => {
    fs.mkdirSync(state, { recursive: true });
    fs.symlinkSync(state, dir + "/link");
    expect(writesPresses(`rm ${dir}/link/presses.json`, state, repo, ROOT)).toBe(true);
    expect(editsBoardFile("Edit", `${dir}/link/presses.json`, repo, "", "", state, ROOT)).toBe("records");
    // and a link to the file itself: a write goes through it, a removal takes only the link
    fs.writeFileSync(state + "/presses.json", "{}");
    fs.symlinkSync(state + "/presses.json", dir + "/out");
    const at = (c: string) => writesPresses(c, state, repo, ROOT);
    for (const c of [`echo x > ${dir}/out`, `echo x | tee ${dir}/out`, `cp /tmp/x ${dir}/out`, `truncate -s0 ${dir}/out`]) expect(at(c), c).toBe(true);
    for (const c of [`cat ${dir}/out`, `rm ${dir}/out`]) expect(at(c), c).toBe(false);
    expect(editsBoardFile("Write", dir + "/out", repo, "", "", state, ROOT)).toBe("records");
  });

  for (const [who, extra] of [["the PM", PM], ["a member", MEMBER]] as const) {
    it(`the guard refuses ${who}'s Write, Edit and shell writes; reads and a copy out pass`, () => {
      for (const f of FILES) {
        for (const d of [state, `${dir}/state-root/other`]) {
          expect(call("Write", { file_path: `${d}/${f}`, content: "{}" }, extra)).toBe(`${RECORDS_BY_HAND}\n${REPAIR}`);
          expect(call("Bash", { command: `echo x > ${d}/${f}` }, extra)).toBe(RECORDS_BY_HAND);
        }
        expect(call("Edit", { file_path: `${state}/${f}`, old_string: "a", new_string: "b" }, extra)).toBe(`${RECORDS_BY_HAND}\n${REPAIR}`);
        for (const command of [`cp /tmp/x ${state}/${f}`, `mv ${state}/${f} /tmp/x`, `sed -i s/a/b/ ${state}/${f}`]) expect(call("Bash", { command }, extra), command).toBe(RECORDS_BY_HAND);
        for (const command of [`cat ${state}/${f}`, `cp ${state}/${f} /tmp/x`, `rm board/e2e/t230-${f}`]) expect(call("Bash", { command }, extra), command).toBe("");
        expect(call("Write", { file_path: `${repo}/test/fixtures/${f}`, content: "{}" }, extra)).toBe("");
      }
      expect(RECORDS_BY_HAND).toContain("presses.json");
    });
  }
});

// T943: the two holes T910 merged with are closed; its four false refusals stay, since each try at one let something through
describe("T943: two holes in the press record's guard, closed as extra refusals", () => {
  /** The guard asked with this project's state folder really there, its record in it. */
  const kept = () => {
    fs.mkdirSync(state, { recursive: true });
    fs.writeFileSync(state + "/presses.json", "{}");
    return (c: string) => writesPresses(c, state, repo, ROOT);
  };

  it("1: refuses rm -r of a link to the state folder with a slash at the end, which empties it", () => {
    fs.mkdirSync(state, { recursive: true });
    fs.symlinkSync(state, dir + "/link");
    fs.symlinkSync(dir, dir + "/up");
    expect(writesPresses(`rm -rf ${dir}/link/`, state, repo, ROOT)).toBe(false); // nothing of the record's in it
    const at = kept();
    for (const c of [`rm -rf ${dir}/link/`, `rm -rf "${dir}/link/"`, `rm -rf ${dir}/link//`, `cd ${dir} && rm -rf link/`, `rm -rf ${dir}/up/`, `mv ${dir}/link/ /tmp/x`]) expect(at(c), c).toBe(true);
    // without the slash only the link goes
    for (const c of [`rm -rf ${dir}/link`, `cd ${dir} && rm -rf link`]) expect(at(c), c).toBe(false);
  });

  it("2: refuses mv with a character class, a range or a digit that can be the record", () => {
    for (const d of [ST, `${ROOT}/other`]) {
      for (const w of ["[[:alpha:]]*", "[[:alpha:][:digit:]]*", "[]p]resses.json", "[!]x]resses.json", "[[.p.]]resses.json", "{p..p}resses.json", "{a..z}resses.json", "{z..a..1}resses.json", "*4*", "*42.tmp", "presses.json.42???.tmp", "*.{41270..41279}.tmp"]) {
        for (const c of [`mv ${d}/${w} /tmp/x`, `cd ${d} && mv ${w} /tmp/x`, `rm ${d}/${w}`]) expect(refused(c), c).toBe(true);
      }
      for (const w of ["[[:alpha:]]*.log", "*4*.log", "{1..9}.json", "{a..c}.json", "2026-12-24.json"]) expect(refused(`mv ${d}/${w} /tmp/x`), w).toBe(false);
    }
    // anywhere else they pass
    for (const c of ["mv build/[[:alpha:]]* /tmp/x", "mv logs/*4* /tmp/x", "mv {a..c}.txt old/"]) expect(refused(c), c).toBe(false);
  });

  // faults 3 and 4, false refusals, are dropped (D-T943rounds5): reading these words more closely let others through
  it("3: still refuses rm -r and mv of a name with an unclosed brace, in any folder", () => {
    const at = kept();
    for (const c of ['rm -rf "build/weird{name"', "rm -rf build/weird{name", 'mv "a{b" c', `rm -rf ${dir}/x/{../${path.relative(dir, state)},'{'}`, `cd ${path.dirname(state)} && rm -rf {${path.basename(state)},'{{'}`]) expect(at(c), c).toBe(true);
  });

  it("4: still refuses rm -r and mv of a brace or wildcard word over 1,024 characters", () => {
    const at = kept();
    for (const n of [120, 5000]) {
      const many = Array.from({ length: n }, (_, i) => `chunk-${i}`).join(",");
      for (const c of [`rm -rf build/{${many}}`, `mv build/{${many}} /tmp/x`, `rm -rf ${dir}/{${many},${path.basename(state)}}`]) expect(at(c), `${n}: ${c.slice(0, 60)}`).toBe(true);
    }
  });

  // fault 5 is dropped (D-T943rounds3): what a variable holds can't be told safely
  it("5: still refuses a copy of a file named presses.json to a folder in a variable", () => {
    for (const f of FILES) for (const c of [`cp test/fixtures/${f} "$T/"`, `T=/tmp/a; cp test/fixtures/${f} "$T/"`, `T=$(mktemp -d); mv test/fixtures/${f} "$T"`, `S=${ST}; cp /tmp/${f} "$S/"`]) expect(refused(c), c).toBe(true);
    // with the folder written out it passes
    for (const f of FILES) expect(refused(`cp test/fixtures/${f} /tmp/a/`), f).toBe(false);
  });

  // fault 6 is dropped (D-T943rounds4): a project may have either name, and its record is kept there
  it("6: still refuses a wildcard move or copy in usage-days and feedback, beside the projects' folders", () => {
    for (const d of ["usage-days", "feedback"]) {
      const at = `${ROOT}/${d}`;
      for (const c of [`mv ${at}/*.json /tmp/`, `mv ${at}/* ${at}/old/`, `cd ${at} && mv *.json /tmp/`, `cp /tmp/presses.* ${at}/`, `rm ${at}/presses.json`]) expect(refused(c), c).toBe(true);
      // a file by its own name passes
      expect(refused(`mv ${at}/2026-12-24.json /tmp/`), d).toBe(false);
    }
  });

  it("still refuses what an earlier try at faults 3 and 4 let through (the safety review's round 5)", () => {
    const at = kept(), long = "*".repeat(1100);
    fs.symlinkSync(state, `${dir}/a{b`);
    for (const c of [`rm '${dir}/a{b'/[p]resses.json`, `shopt -s dotglob; rm -rf ${dir}/${long}`, `shopt -s nocaseglob; mv ${state}/PRESSES${long}N /tmp/x`]) expect(at(c), c.slice(0, 80)).toBe(true);
    // a path through "${HOME}", with a wildcard in it
    const root = `${os.homedir()}/.t943-none`;
    expect(writesPresses('mv "${HOME}"/.t943-none/[o]wn/presses.json /tmp/x', `${root}/own`, repo, root)).toBe(true);
  });
});
