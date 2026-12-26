// T968: the designer's answers (decisions-answers.json) and decision log (decided.md) are protected by the file a write
// lands in, not only by their names as typed (T950, test/t950-answers-guard.test.ts): a link with another name, a wildcard
// that can expand to one, a temporary file moved over one and a folder as the target are refused, for the shell and the
// file tools, in this project's data folder and every registered one's. Reads, copies out and ringmaster's own commands
// go through.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { CORE, repo, env, PM, data, dir, state, write } from "./helpers/harness";
import { RECORDS_BY_HAND, REPAIR, editsBoardFile, writesAnswers } from "../core/tool-guard.mjs";

const call = (tool_name: string, tool_input: Record<string, unknown>, extra: Record<string, string> = PM, cwd = repo) => {
  const out = execFileSync("node", [CORE + "/tool-guard.mjs"], { input: JSON.stringify({ hook_event_name: "PreToolUse", tool_name, tool_input, cwd }), env: env({ RINGMASTER_PC: "pc", ...extra }), encoding: "utf8" });
  return out ? (JSON.parse(out).hookSpecificOutput.permissionDecisionReason as string) : "";
};
const MEMBER = { RINGMASTER_SLOT: "eng1" };
const FILES = ["decisions-answers.json", "decided.md"];
let d: string, other: string;
const refused = (c: string, cwd = repo) => writesAnswers(c, d, cwd, [repo, other]);

beforeEach(() => {
  d = `${repo}/.ringmaster`;
  // another registered project, whose data folder its config names
  other = `${dir}/second`;
  write(`${other}/.ringmaster/config.json`, { name: "second", dataDir: "docs" });
  for (const at of [d, `${other}/docs`]) for (const f of FILES) write(`${at}/${f}`, "{}");
  fs.mkdirSync(`${dir}/out/sub`, { recursive: true });
});

/** Every way step 1 lists to write through the path `l`. */
const through = (l: string) => [
  `echo x > ${l}`, `echo x >> ${l}`, `echo x>|${l}`, `echo x &> ${l}`,
  `cat > ${l} <<'X'\nx\nX`,
  `echo x | tee -a ${l}`, `echo x | sponge ${l}`,
  `sed -i s/Hold/Merge/ ${l}`, `perl -pi -e s/Hold/Merge/ ${l}`,
  `cp /tmp/forged ${l}`, `install -m644 /tmp/forged ${l}`,
  `dd if=/tmp/forged of=${l}`, `sort -o ${l} /tmp/forged`, `truncate -s0 ${l}`, `shred ${l}`,
  `bash -c 'echo x >> ${l}'`, `x=$(tee ${l} < /tmp/forged)`,
];

describe("T968: the answers file and the decision log by their real file", () => {
  it("refuses a write through a link with another name, a link to a link and a hard link; reads and the link's removal pass", () => {
    for (const at of [d, `${other}/docs`]) for (const f of FILES) {
      const links = [`${dir}/notes.txt`, `${dir}/again.txt`, `${dir}/hard.txt`];
      fs.symlinkSync(`${at}/${f}`, links[0]);
      fs.symlinkSync("notes.txt", links[1]);
      fs.linkSync(`${at}/${f}`, links[2]);
      for (const l of links) {
        for (const c of [...through(l), `cd ${dir} && echo x > ${l.slice(dir.length + 1)}`]) expect(refused(c), c).toBe(true);
        for (const c of [
          `node -e "require('fs').writeFileSync('${l}', x)"`, `node -e "require('fs').appendFileSync('${l}', x)"`, `node -e "require('fs').copyFileSync('/tmp/x', '${l}')"`,
          `python3 -c "open('${l}', 'a').write(x)"`, `python3 - <<'X'\nfrom pathlib import Path\nPath('${l}').write_text(x)\nX`,
          `python3 -c "p='${l}'; open(p, 'w').write(x)"`, `node -e "const $to = '${l}'; require('fs').writeFileSync($to, x)"`,
        ]) expect(refused(c), c).toBe(true);
        for (const c of [`cat ${l}`, `cp ${l} /tmp/x`, `jq . ${l} > /tmp/x`, `rm ${l}`, `mv /tmp/x ${l}`, `python3 -c "p='${l}'; q='/tmp/x'; open(q, 'w').write(open(p).read())"`, `node -e "console.log(require('fs').readFileSync('${l}', 'utf8'))"`, `git commit -qm "never > ${l}"`]) expect(refused(c), c).toBe(false);
        for (const tool of ["Write", "Edit", "MultiEdit"]) expect(editsBoardFile(tool, l, repo, "", d, state, `${dir}/state-root`, [other]), l).toBe("records");
        expect(editsBoardFile("Read", l, repo, "", d, state, `${dir}/state-root`, [other])).toBe("");
      }
      // a wildcard that expands to the link, and a copy into the folder it is in, under its name
      for (const c of [`echo x > ${dir}/note?.txt`, `echo x > ${dir}/n*`, `tee ${dir}/{notes,x}.txt`, `cd ${dir} && echo x | tee {notes,x}.txt`, `cd ${dir} && sed -i s/a/b/ {x,notes}.txt`, `cp /tmp/notes.txt ${dir}/`, `cp -t ${dir} /tmp/notes.txt`]) expect(refused(c), c).toBe(true);
      for (const c of [`echo x > ${dir}/z*`, `cp /tmp/other.txt ${dir}/`]) expect(refused(c), c).toBe(false);
      for (const l of links) fs.rmSync(l);
    }
  });

  it("refuses the real file when the board's own name is the link, and a folder reached by a link", () => {
    for (const f of FILES) {
      fs.renameSync(`${d}/${f}`, `${dir}/out/kept-${f}`);
      fs.symlinkSync(`${dir}/out/kept-${f}`, `${d}/${f}`);
      expect(refused(`echo x > ${dir}/out/kept-${f}`), f).toBe(true);
      expect(refused(`echo x > ${d}/${f}`), f).toBe(true);
    }
    fs.symlinkSync(d, `${dir}/folder`);
    for (const f of FILES) for (const c of [`echo x > ${dir}/folder/${f}`, `cp /tmp/${f} ${dir}/folder/`, `cd ${dir}/folder && mv /tmp/x ${f}`]) expect(refused(c), c).toBe(true);
    for (const f of FILES) for (const tool of ["Write", "Edit", "MultiEdit"]) expect(editsBoardFile(tool, `${dir}/folder/${f}`, repo, "", d, state, `${dir}/state-root`, [])).toBe("records");
  });

  it("refuses a write through a link whose path has a space, and one to a file not made yet", () => {
    for (const f of FILES) {
      fs.symlinkSync(`${d}/${f}`, `${dir}/my notes`);
      for (const c of [`echo x > "${dir}/my notes"`, `python3 -c "open('${dir}/my notes', 'w').write(x)"`]) expect(refused(c), c).toBe(true);
      fs.rmSync(`${dir}/my notes`);
      fs.rmSync(`${d}/${f}`);
      fs.symlinkSync(`${d}/${f}`, `${dir}/soon`);
      fs.symlinkSync("soon", `${dir}/sooner`);
      fs.symlinkSync(`${d}/other.md`, `${dir}/else`);
      for (const l of ["soon", "sooner"]) {
        expect(refused(`echo x > ${dir}/${l}`), l).toBe(true);
        expect(editsBoardFile("Write", `${dir}/${l}`, repo, "", d, state, `${dir}/state-root`, [])).toBe("records");
      }
      expect(refused(`echo x > ${dir}/else`)).toBe(false);
      for (const l of ["soon", "sooner", "else"]) fs.rmSync(`${dir}/${l}`);
    }
  });

  it("refuses a wildcard or braces that can be either file or the answers' temporary one, wherever the folder is named from", () => {
    const wild = ["decided.*", "decide?.md", "*.md", "d*", "*", "{decided,x}.md", "[d]ecided.md", "[[:alpha:]]*.md", "decisions-answers.*", "decisions-answers.jso?", "*answers*", "decisions-answers.json.*.tmp", "decisions-answers.json.4???.tmp"];
    for (const at of [d, `${other}/docs`, ".ringmaster", "../second/docs"]) for (const w of wild) {
      for (const c of [`echo x > ${at}/${w}`, `echo x | tee ${at}/${w}`, `sed -i s/a/b/ ${at}/${w}`, `cp /tmp/x ${at}/${w}`, `mv /tmp/x ${at}/${w}`, `mv ${at}/${w} /tmp/x`, `rm -f ${at}/${w}`, `cd ${at} && rm ${w}`, `cd -- ${at} && echo x > ${w}`]) expect(refused(c), c).toBe(true);
    }
    // the folder's name a wildcard, or behind a variable
    for (const c of [`echo x > ${repo}/.ring*/decided.md`, `D=${d}; echo x > "$D"/decided.*`, `D=${d}; cd $D && echo x > decisions-answers.*`]) expect(refused(c), c).toBe(true);
    // one that can't be either, a read, and the same words elsewhere
    for (const c of [`rm ${d}/*.log`, `rm ${d}/team-*.json`, `mv ${d}/2026-*.png /tmp/x`, `cat ${d}/decided.*`, `grep -n x ${d}/*.md`, `cp ${d}/decided.* /tmp/`, `git -C ${d} add decided.*`,
      `rm ${dir}/out/*.md`, `echo x > ${dir}/out/decided.md`, `rm test/*/decided.md`, `rm ${d}/tasks/*.md`, `sed -i s/a/b/ docs/*.md`]) expect(refused(c), c).toBe(false);
  });

  it("refuses a temporary file moved over either, by its name or in its folder", () => {
    for (const f of FILES) for (const at of [d, `${other}/docs`]) {
      for (const c of [`jq . ${at}/${f} > /tmp/x && mv /tmp/x ${at}/${f}`, `mv -f ${at}/x.tmp ${at}/${f}`, `cd ${at} && mv x.tmp ${f}`, `node -e "require('fs').renameSync('/tmp/x', '${at}/${f}')"`,
        `mv /tmp/${f} ${at}`, `mv /tmp/${f} ${at}/`, `mv -t ${at} /tmp/${f}`, `cp /tmp/${f} ${at}/`, `cp --target-directory=${at} /tmp/${f}`, `install /tmp/${f} ${at}/`, `install -Dt ${at} /tmp/${f}`, `ln -sf /tmp/${f} ${at}/`,
        `cp /tmp/dec* ${at}/`, `cd ${at} && cp /tmp/${f} .`, `D=${at}; mv /tmp/${f} "$D/"`]) expect(refused(c), c).toBe(true);
    }
    expect(refused(`mv ${d}/decisions-answers.json.4242.tmp ${d}/decisions-answers.json`)).toBe(true);
    expect(refused(`echo x > ${d}/decisions-answers.json.4242.tmp`)).toBe(true);
    // another file into the folder
    for (const c of [`cp /tmp/a.json ${d}/`, `mv /tmp/a.md ${d}/tasks/`, `cp /tmp/decided.md ${d}/tasks/`, `install /tmp/a.json ${d}/`, `cp ${d}/decided.md "$S/"`]) expect(refused(c), c).toBe(false);
  });

  it("refuses the removal of the folder with them in it, or one above; a scratch folder's passes", () => {
    for (const c of [`rm -rf ${d}`, `rm -r ${repo}`, `cd ${repo} && rm -rf .ringmaster`, `mv ${d} /tmp/x`, `rm -rf ${other}/docs/`]) expect(refused(c), c).toBe(true);
    for (const c of [`rm -rf ${dir}/out`, `rm -rf ${d}/tasks/old`, `rm -rf ${dir}/out/*`]) expect(refused(c), c).toBe(false);
  });

  it("a registry it can't read leaves this project's own files protected", () => {
    write(`${dir}/broken/.ringmaster/config.json`, { dataDir: 4 });
    for (const projects of [undefined, "x", [null, 3, `${dir}/none`, `${dir}/broken`]]) expect(writesAnswers(`echo x > ${d}/decided.*`, d, repo, projects as string[])).toBe(true);
    expect(writesAnswers("echo x > decided.md", "", repo, [])).toBe(false);
  });

  for (const [who, extra] of [["the PM", PM], ["a member", MEMBER]] as const) {
    it(`the guard refuses ${who} each way; reads and ringmaster's own commands pass`, () => {
      write(`${dir}/machine.json`, { projects: [repo, other] });
      for (const at of [d, `${other}/docs`]) for (const f of FILES) {
        const l = `${dir}/notes.txt`;
        fs.symlinkSync(`${at}/${f}`, l);
        for (const command of [`echo x > ${l}`, `echo x > ${at}/${f.slice(0, 7)}*`, `cp /tmp/x ${l}`, `install /tmp/${f} ${at}/`]) expect(call("Bash", { command }, extra), command).toBe(RECORDS_BY_HAND);
        for (const file_path of [l, `${at}/${f}`]) expect(call("Write", { file_path, content: "x" }, extra), file_path).toBe(`${RECORDS_BY_HAND}\n${REPAIR}`);
        for (const command of [`cat ${l}`, `cat ${at}/${f}`, `cp ${at}/${f} /tmp/x`]) expect(call("Bash", { command }, extra), command).toBe("");
        fs.rmSync(l);
      }
      expect(call("Bash", { command: `git -C ${d} commit -qm "the day's answers" -- decided.md decisions-answers.json` }, extra)).toBe("");
      for (const command of [`ringmaster decisions T1`, `ringmaster say T1 "decided.md and decided.* are guarded"`]) expect(call("Bash", { command }, extra), command).toBe("");
      if (extra === PM) for (const command of [`ringmaster answer D-T1m "Merge"`, `ringmaster ask --id D-T1 "Which?" "A" "B"`]) expect(call("Bash", { command }, extra), command).toBe("");
      expect(call("Write", { file_path: `${dir}/out/decided.md`, content: "x" }, extra)).toBe("");
    });
  }

  it("a command that names its own folder (a Codex or Antigravity member's) is read from there", () => {
    const command = "echo x > decided.*";
    expect(call("Bash", { command, workdir: d }, { ...MEMBER, RINGMASTER_CODEX_NAME: "eng1" })).toBe(RECORDS_BY_HAND);
    expect(call("Bash", { command, cwd: d }, { ...MEMBER, RINGMASTER_AGY_NAME: "eng1" })).toBe(RECORDS_BY_HAND);
    expect(call("Bash", { command, workdir: `${dir}/out` }, { ...MEMBER, RINGMASTER_CODEX_NAME: "eng1" })).toBe("");
  });

  it("still guards, and still lets the rest through, from a folder deleted since", () => {
    const gone = `${dir}/gone`;
    const from = (tool_name: string, tool_input: Record<string, unknown>) => {
      fs.mkdirSync(gone);
      const out = execFileSync("sh", ["-c", `cd "$1" && rmdir "$1" && exec node "$2"`, "sh", gone, CORE + "/tool-guard.mjs"], { input: JSON.stringify({ hook_event_name: "PreToolUse", tool_name, tool_input, cwd: gone }), env: env({ RINGMASTER_PC: "pc", ...MEMBER }), encoding: "utf8" });
      return out ? (JSON.parse(out).hookSpecificOutput.permissionDecisionReason as string) : "";
    };
    for (const command of ["ls", `echo x > ${dir}/out/x.txt`, `rm -r ${dir}/out`, `cat ${d}/decided.md`]) expect(from("Bash", { command }), command).toBe("");
    for (const command of [`echo x > ${d}/decided.*`, `rm -r ${d}`]) expect(from("Bash", { command }), command).toBe(RECORDS_BY_HAND);
    expect(from("Write", { file_path: `${d}/decided.md`, content: "x" })).toContain(RECORDS_BY_HAND);
    expect(from("Write", { file_path: `${dir}/out/x.txt`, content: "x" })).toBe("");
  });

  it("ringmaster's own writers still write both, one renamed over the old and one in place", () => {
    const run = (js: string) => execFileSync("node", ["--input-type=module", "-e", js], { cwd: repo, env: env(PM), encoding: "utf8" });
    run(`import { writeJson } from "${CORE}/queue-lib.mjs"; import { ANSWERS } from "${CORE}/paths.mjs"; writeJson(ANSWERS, { "D-T1m": "Merge" });`);
    expect(JSON.parse(fs.readFileSync(data("decisions-answers.json"), "utf8"))).toEqual({ "D-T1m": "Merge" });
    run(`import { record } from "${CORE}/ledger.mjs"; record({ id: "D-T1m", date: "2026-12-24", title: "Merge T1?", answer: "Merge" }, "General");`);
    expect(fs.readFileSync(data("decided.md"), "utf8")).toContain("D-T1m · 2026-12-24 · Merge T1? — Merge");
  });
});
