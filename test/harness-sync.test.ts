// ringmaster sync: a release from the source's main, and the board's page built once per version, against a scratch
// project (test/helpers/harness.ts).
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { ROOT, BIN, dir, env, write, read } from "./helpers/harness";

// a board/ with no packages: its build is the page stub a test writes to board/package.json (T335: no real tsc/vite build)
const STUB_LOCK = "lockfileVersion: '9.0'\n\nsettings:\n  autoInstallPeers: true\n  excludeLinksFromLockfile: false\n\nimporters:\n\n  .: {}\n";

describe("ringmaster sync", () => {
  it("copies the source's main into a release, refuses a broken one, and keeps the last good copy", { timeout: 60_000 }, () => {
    const src = dir + "/src";
    execFileSync("git", ["clone", "-q", ROOT, src]);
    const g = (...a: string[]) => execFileSync("git", ["-C", src, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { encoding: "utf8", stdio: "pipe" });
    g("checkout", "-q", "-B", "main", "HEAD");
    write(src + "/board/package.json", { name: "board", private: true, scripts: { build: `node -e "require('fs').mkdirSync('dist',{recursive:true});require('fs').writeFileSync('dist/index.html','page')"` } });
    write(src + "/board/pnpm-lock.yaml", STUB_LOCK);
    g("add", "-A"); g("commit", "-qm", "a stub page");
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
    fs.writeFileSync(src + "/core/settings/context-limits.json", "{ not json");
    g("commit", "-qam", "break it");
    const bad = sync();
    expect(bad.status).toBe(1);
    // one node per check (T245): each broken file is still named, and only those
    expect(bad.stderr).toContain("core/ask.mjs does not parse");
    expect(bad.stderr).toContain("core/settings/context-limits.json is not JSON");
    expect(bad.stderr.match(/does not parse|is not JSON/g)).toHaveLength(2);
    expect(fs.readlinkSync(dir + "/h/current")).toBe(first);
    expect(read(dir + "/h/sync.json")).toMatchObject({ ok: false });
  });

  it("a parse check whose node doesn't run fails the sync (T245 review)", { timeout: 60_000 }, () => {
    const src = dir + "/src";
    execFileSync("git", ["clone", "-q", ROOT, src]);
    const g = (...a: string[]) => execFileSync("git", ["-C", src, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { encoding: "utf8", stdio: "pipe" });
    g("checkout", "-q", "-B", "main", "HEAD");
    const realNode = execFileSync("sh", ["-c", "command -v node"], { encoding: "utf8" }).trim();
    // a node that dies on the module parse check (it prints nothing, so no file is named) and runs as itself otherwise
    const fake = dir + "/fakebin";
    fs.mkdirSync(fake, { recursive: true });
    fs.writeFileSync(fake + "/node", `#!/bin/sh\ncase "$*" in *--experimental-vm-modules*) exit 1;; esac\nexec ${realNode} "$@"\n`, { mode: 0o755 });
    fs.writeFileSync(src + "/core/ask.mjs", "this is not javascript (");
    g("commit", "-qam", "break it");
    const e = env({ RINGMASTER_SOURCE: src });
    const r = spawnSync(BIN, ["sync"], { env: { ...e, PATH: fake + ":" + e.PATH }, encoding: "utf8" });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("node didn't finish the 'does not parse' check (xargs exited 123)");
    expect(fs.existsSync(dir + "/h/current")).toBe(false);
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
    write(src + "/board/pnpm-lock.yaml", STUB_LOCK);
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

  it("a built page that can't be swapped in is a failed build: sync.json says so, never left on building (T269 review)", { timeout: 120_000 }, () => {
    const src = dir + "/src";
    execFileSync("git", ["clone", "-q", ROOT, src]);
    const g = (...a: string[]) => execFileSync("git", ["-C", src, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { encoding: "utf8", stdio: "pipe" });
    g("checkout", "-q", "-B", "main", "HEAD");
    // the build itself (in releases/.page.*/board) makes every release's board/ read-only, so neither the exchange nor
    // the rename aside can be done
    const lock = "const fs=require('fs'),r='../..';for(const d of fs.readdirSync(r))if(!d.startsWith('.')&&fs.existsSync(r+'/'+d+'/board'))fs.chmodSync(r+'/'+d+'/board',0o555);";
    const page = (what: string, extra = "") => write(src + "/board/package.json", { name: "board", private: true, scripts: { build: `node -e "require('fs').mkdirSync('dist',{recursive:true});require('fs').writeFileSync('dist/index.html','${what}');${extra}"` } });
    write(src + "/board/pnpm-lock.yaml", STUB_LOCK);
    page("page one");
    g("add", "-A"); g("commit", "-qm", "a page");
    const sync = () => spawnSync(BIN, ["sync"], { env: env({ RINGMASTER_SOURCE: src }), encoding: "utf8" });
    expect(sync().status).toBe(0);
    page("page two", lock);
    g("commit", "-qam", "a page that can't land");
    const r = sync();
    for (const d of fs.readdirSync(dir + "/h/releases")) if (fs.existsSync(`${dir}/h/releases/${d}/board`)) fs.chmodSync(`${dir}/h/releases/${d}/board`, 0o755);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("board page build failed");
    expect(fs.readFileSync(dir + "/h/current/board/dist/index.html", "utf8")).toBe("page one");
    expect(read(dir + "/h/sync.json")).toMatchObject({ ok: true, page: "failed", error: expect.stringContaining("couldn't be swapped in") });
    expect(fs.existsSync(dir + "/h/current/.page.done")).toBe(false);
    expect(read(dir + "/h/current/.page.failed")).toMatchObject({ count: 1 });
    expect(fs.readFileSync(dir + "/h/current/board-build.log", "utf8")).toContain("swap.mjs: ");
  });
});
