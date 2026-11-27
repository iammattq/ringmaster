// ringmaster sync: a release from the source's main, and the board's page built once per version, against a scratch
// project (test/helpers/harness.ts).
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { ROOT, BIN, dir, env, write, read } from "./helpers/harness";

describe("ringmaster sync", () => {
  it("copies the source's main into a release, refuses a broken one, and keeps the last good copy", { timeout: 60_000 }, () => {
    const src = dir + "/src";
    execFileSync("git", ["clone", "-q", ROOT, src]);
    const g = (...a: string[]) => execFileSync("git", ["-C", src, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { encoding: "utf8", stdio: "pipe" });
    g("checkout", "-q", "-B", "main", "HEAD");
    const sync = () => spawnSync(BIN, ["sync"], { env: env({ RINGMASTER_SOURCE: src }), encoding: "utf8" });
    const ok = sync();
    expect(ok.stdout).toContain("is main");
    const first = fs.readlinkSync(dir + "/h/current");
    expect(fs.existsSync(dir + "/h/current/core/pm-guard.mjs")).toBe(true);
    // the harness's own packages, for the board server (web-push: the phone's notifications, T59), the dev ones not
    expect(fs.existsSync(dir + "/h/current/node_modules/web-push/package.json")).toBe(true);
    expect(fs.existsSync(dir + "/h/current/node_modules/vitest")).toBe(false);
    expect(read(dir + "/h/sync.json").ok).toBe(true);
    fs.writeFileSync(src + "/core/ask.mjs", "this is not javascript (");
    g("commit", "-qam", "break it");
    const bad = sync();
    expect(bad.status).toBe(1);
    expect(bad.stderr).toContain("core/ask.mjs does not parse");
    expect(fs.readlinkSync(dir + "/h/current")).toBe(first);
    expect(read(dir + "/h/sync.json")).toMatchObject({ ok: false });
  });
});

describe("ringmaster sync: the board's page", () => {
  it("builds board/ once per version, ships no node_modules, and keeps the last good page when a build fails", { timeout: 120_000 }, () => {
    const src = dir + "/src";
    execFileSync("git", ["clone", "-q", ROOT, src]);
    const g = (...a: string[]) => execFileSync("git", ["-C", src, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { encoding: "utf8", stdio: "pipe" });
    g("checkout", "-q", "-B", "main", "HEAD");
    const page = (what: string) => write(src + "/board/package.json", { name: "board", private: true, scripts: { build: `node -e "require('fs').mkdirSync('dist',{recursive:true});require('fs').writeFileSync('dist/index.html','${what}')${what === "fail" ? ";process.exit(1)" : ""}"` } });
    page("page one");
    write(src + "/board/pnpm-lock.yaml", "lockfileVersion: '9.0'\n\nsettings:\n  autoInstallPeers: true\n  excludeLinksFromLockfile: false\n\nimporters:\n\n  .: {}\n");
    g("add", "-A"); g("commit", "-qm", "a page");
    const sync = () => spawnSync(BIN, ["sync"], { env: env({ RINGMASTER_SOURCE: src }), encoding: "utf8" });
    // T100: the page build's scratch folder goes when it ends, with no "work: unbound variable" from its EXIT trap
    const scratch = () => fs.readdirSync(dir + "/h/releases").filter(f => f.startsWith(".page."));
    const first = sync();
    expect(first.status).toBe(0);
    expect(first.stderr).not.toMatch(/unbound variable/);
    expect(scratch()).toEqual([]);
    expect(fs.readFileSync(dir + "/h/current/board/dist/index.html", "utf8")).toBe("page one");
    expect(fs.existsSync(dir + "/h/current/board/node_modules")).toBe(false);
    page("fail");
    g("commit", "-qam", "a broken page");
    const r = sync();
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("board page build failed");
    expect(fs.readFileSync(dir + "/h/current/board/dist/index.html", "utf8")).toBe("page one");
    expect(r.stderr).not.toMatch(/unbound variable/);
    expect(scratch()).toEqual([]);
    expect(read(dir + "/h/sync.json")).toMatchObject({ ok: true, error: expect.stringContaining("board page build failed") });
  });
});
