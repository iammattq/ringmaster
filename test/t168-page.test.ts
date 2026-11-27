// T168: `ringmaster page` says which board page is served: its commit and build time, and whether it is main's head.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { BIN, dir, env, write } from "./helpers/harness";

let src: string;
const g = (...a: string[]) => execFileSync("git", ["-C", src, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { encoding: "utf8", stdio: "pipe" }).trim();
const commit = (msg: string, file = "board/x.txt") => { write(`${src}/${file}`, msg); g("add", "-A"); g("commit", "-qm", msg); return g("rev-parse", "--short=10", "HEAD"); };
const page = () => spawnSync(BIN, ["page"], { env: env({ RINGMASTER_SOURCE: src }), encoding: "utf8" });
/** A harness whose current release serves a page built from `c`. */
const live = (c: string, builtAt = "2026-11-25T12:37:33.000Z") => {
  write(`${dir}/h/releases/abc/board/dist/page.json`, { commit: c, subject: "the subject sync recorded", builtAt });
  fs.symlinkSync("releases/abc", `${dir}/h/current`);
};

describe("ringmaster page (T168)", () => {
  const setup = () => { src = dir + "/src"; fs.mkdirSync(src); g("init", "-q", "-b", "main"); };

  it("a page at main's head: its commit, subject and local build time, and yes", () => {
    setup();
    const c = commit("the page's commit");
    live(c);
    const r = page();
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain(`the board's page: ${c} "the subject sync recorded", built `);
    // local time, never UTC: as the machine's zone writes it
    const d = new Date("2026-11-25T12:37:33.000Z"), p = (n: number) => String(n).padStart(2, "0");
    expect(r.stdout).toContain(`${p(d.getHours())}:${p(d.getMinutes())}:33`);
    expect(r.stdout).not.toContain("12:37:33.000Z");
    expect(r.stdout).toContain(`main's head: yes (${c})`);
  });

  it("a page behind main: how many commits, the newest it lacks, and whether they change the page", () => {
    setup();
    const c = commit("the page's commit");
    live(c);
    commit("T158b: the strip swipes", "board/y.txt");
    const head = commit("docs only", "docs/z.md");
    const r = page();
    expect(r.stdout).toContain(`main's head: no, 2 commits behind main (${head}); the newest it lacks: ${head.slice(0, 7)}`);
    expect(r.stdout).toContain("docs only");
    expect(r.stdout).not.toContain("none of them change the page");
    // only a commit outside board/ and core/: said so
    fs.rmSync(`${dir}/h`, { recursive: true });
    live(g("rev-parse", "--short=10", "HEAD~1"));
    expect(page().stdout).toContain("1 commit behind main");
    expect(page().stdout).toContain("none of them change the page (board/, core/)");
  });

  it("a page from before T168 (no page.json): the current release's, by its done mark and sync.json; else not recorded", () => {
    setup();
    const c = commit("the page's commit");
    fs.mkdirSync(`${dir}/h/releases/abc/board/dist`, { recursive: true });
    fs.symlinkSync("releases/abc", `${dir}/h/current`);
    write(`${dir}/h/sync.json`, { hash: "abc", commit: c, ok: true, page: "building", error: "board page waits for the PC" });
    let r = page();
    expect(r.stdout).toContain("its commit isn't recorded");
    expect(r.stdout).toContain("this release's page is still to land: building or waiting for the PC (board page waits for the PC)");
    write(`${dir}/h/releases/abc/.page.done`, "built\n");
    write(`${dir}/h/sync.json`, { hash: "abc", commit: c, ok: true, page: "built" });
    r = page();
    expect(r.stdout).toContain(`the board's page: ${c} "the page's commit", built `);
    expect(r.stdout).toContain("main's head: yes");
  });
});
