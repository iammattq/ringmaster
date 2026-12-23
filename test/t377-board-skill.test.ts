// T377: the board's Claude Code skill (skills/ringmaster-board/SKILL.md) and install.sh copying it to
// ~/.claude/skills/ringmaster-board once: a first install adds it, a rerun changes nothing, a changed copy is left alone.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "..");
const SKILL = `${ROOT}/skills/ringmaster-board/SKILL.md`;
const which = (c: string) => spawnSync("sh", ["-c", `command -v ${c}`], { encoding: "utf8" }).stdout.trim();
const BASH = which("bash"), GIT = which("git");

describe("the board's skill (T377)", () => {
  const text = fs.readFileSync(SKILL, "utf8");

  it("has a name and a description that says when to load it", () => {
    const front = text.match(/^---\n([\s\S]*?)\n---\n/);
    expect(front).not.toBeNull();
    expect(front![1]).toMatch(/^name: ringmaster-board$/m);
    const desc = front![1].match(/^description: (.+)$/m)?.[1] ?? "";
    expect(desc).toMatch(/how the board works/);
    expect(desc).toMatch(/decide/);
  });

  it("stays a short map: under 150 lines", () => {
    expect(text.split("\n").length).toBeLessThan(150);
  });

  it("ends each section with a link to a docs/ page on the public repo, and every page it links is there", () => {
    const sections = text.split(/^## /m).slice(1);
    expect(sections.length).toBeGreaterThan(3);
    for (const s of sections) {
      const more = s.trim().split(/^More: /m);
      expect(more.length, s.split("\n")[0]).toBe(2);
      expect(more[1], s.split("\n")[0]).toMatch(/^\[[^\]]+\]\(https:\/\/github\.com\/iammattq\/ringmaster\/blob\/main\/docs\//);
    }
    const links = [...text.matchAll(/https:\/\/github\.com\/iammattq\/ringmaster\/blob\/main\/([^)\s]+)/g)].map(m => m[1]!);
    expect(links.length).toBeGreaterThan(0);
    for (const l of links) expect(fs.existsSync(`${ROOT}/${l}`), l).toBe(true);
  });

  it("names the board's views, columns and the add menu's items as the board does", () => {
    // T541: the new shape's columns (Kanban.tsx) and Features view's panes (ideaColumns.tsx; T866: the list and the chat, with This idea opened from the chat's head)
    const kanban = fs.readFileSync(`${ROOT}/board/src/ly1/shape/Kanban.tsx`, "utf8");
    for (const c of ["Queued", "In progress", "In review", "Done"]) { expect(kanban).toContain(`title: '${c}'`); expect(text).toContain(`**${c}**`); }
    const panes = fs.readFileSync(`${ROOT}/board/src/ly1/shape/ideaColumns.tsx`, "utf8");
    expect(panes).toContain("export const CHAT = 'Chat';");
    expect(fs.readFileSync(`${ROOT}/board/src/ly1/shape/Track.tsx`, "utf8")).toContain("ABOUT = 'This idea'");
    expect(text).not.toContain("Where it is");
    for (const c of ["Chat", "This idea"]) expect(text).toContain(`**${c}**`);
    // the header's tabs (pageTitle.ts VIEW_NAMES); no Work board or Releases tab
    const tabs = fs.readFileSync(`${ROOT}/board/src/ly1/pageTitle.ts`, "utf8");
    for (const t of ["Knowledge and Ideas", "Build and Deploy", "Metrics"]) { expect(tabs).toContain(`'${t}'`); expect(text).toContain(`**${t}**`); }
    for (const gone of ["Work board", "Releases tab", "**Releases**", "Later**", "Brainstorms"]) expect(text).not.toContain(gone);
    const add = fs.readFileSync(`${ROOT}/board/src/ly1/AddMenu.tsx`, "utf8");
    // T482, T538, T643: the + window's tabs, Feature then Task then Ask, named in the skill in that order
    expect(add).toContain("export type Tab = 'task' | 'question' | 'feature';");
    const labels = [...add.matchAll(/\{ id: '(?:task|question|feature)', label: '(\w+)'/g)].map(m => m[1]);
    expect(labels).toEqual(["Feature", "Task", "Ask"]);
    expect(text).toContain("three tabs at the top, **Feature**, **Task** and\n**Ask**");
  });
});

describe("install.sh copies the skill once (T377)", () => {
  let dir: string, checkout: string, home: string, fake: string;
  const target = () => `${home}/.claude/skills/ringmaster-board/SKILL.md`;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "t377-skill-"));
    home = `${dir}/home`; fs.mkdirSync(home);
    // a checkout to run from, with the skill in it; its setup is a stand-in that says it ran
    checkout = `${dir}/ringmaster`;
    fs.mkdirSync(`${checkout}/bin`, { recursive: true });
    fs.mkdirSync(`${checkout}/skills/ringmaster-board`, { recursive: true });
    fs.copyFileSync(`${ROOT}/install.sh`, `${checkout}/install.sh`);
    fs.copyFileSync(SKILL, `${checkout}/skills/ringmaster-board/SKILL.md`);
    fs.writeFileSync(`${checkout}/bin/ringmaster`, "#!/bin/sh\necho \"SETUP $*\"\n", { mode: 0o755 });
    spawnSync(GIT, ["init", "-q", checkout]);
    // Linux's path, whatever this machine is: node and git are this machine's own
    fake = `${dir}/fake`; fs.mkdirSync(fake);
    fs.writeFileSync(`${fake}/uname`, "#!/bin/sh\necho Linux\n", { mode: 0o755 });
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  const install = () => {
    const r = spawnSync(BASH, [`${checkout}/install.sh`], {
      encoding: "utf8",
      env: { PATH: `${fake}:${process.env.PATH}`, HOME: home, INSTALL_TTY: `${dir}/no-tty`, NO_COLOR: "1" },
    });
    return { ...r, out: r.stdout + r.stderr };
  };

  it("adds it on the first install, then hands over to the setup", () => {
    const r = install();
    expect(r.status, r.out).toBe(0);
    expect(fs.readFileSync(target(), "utf8")).toBe(fs.readFileSync(SKILL, "utf8"));
    expect(r.out).toContain("Added the board's skill for Claude Code");
    expect(r.out.trim().split("\n").at(-1)).toBe("SETUP setup");
  });

  it("changes nothing on a rerun, and says nothing about it", () => {
    install();
    const before = fs.statSync(target()).mtimeMs;
    const r = install();
    expect(r.status, r.out).toBe(0);
    expect(r.out).not.toContain("skill");
    expect(fs.statSync(target()).mtimeMs).toBe(before);
  });

  it("leaves a copy the person changed as it is", () => {
    install();
    fs.appendFileSync(target(), "\nMy own note.\n");
    const mine = fs.readFileSync(target(), "utf8");
    const r = install();
    expect(r.status, r.out).toBe(0);
    expect(fs.readFileSync(target(), "utf8")).toBe(mine);
    expect(r.out).toContain("Left");
    expect(r.out).toContain("as it is");
  });

  it("goes on to the setup when the checkout has no skill", () => {
    fs.rmSync(`${checkout}/skills`, { recursive: true });
    const r = install();
    expect(r.status, r.out).toBe(0);
    expect(fs.existsSync(target())).toBe(false);
    expect(r.out.trim().split("\n").at(-1)).toBe("SETUP setup");
  });
});
