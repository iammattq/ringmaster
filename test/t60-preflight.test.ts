import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";

let root: string;
const git = (...args: string[]) => execFileSync("git", ["-C", root, "-c", "user.name=test",
  "-c", "user.email=test@example.org", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8" }).trim();

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "t60-"));
  for (const d of ["board/e2e", "core", "bin", "tmp"]) fs.mkdirSync(root + "/" + d, { recursive: true });
  fs.copyFileSync(path.resolve(__dirname, "../board/e2e/t60.sh"), root + "/board/e2e/t60.sh");
  git("init", "-q");
  for (const d of ["board", "core"]) {
    fs.writeFileSync(root + "/" + d + "/marker", d);
    git("add", d + "/marker");
    git("commit", "-qm", d);
  }
  git("archive", "-o", "base file.tar", "HEAD", "board", "core");

  const stub = (file: string, body: string) =>
    fs.writeFileSync(root + "/" + file, "#!/bin/sh\n" + body + "\n", { mode: 0o755 });
  stub("bin/pnpm", `
    echo "pnpm $1" >> "$LOG"
    case $1 in
      install) mkdir node_modules ;;
      exec) mkdir dist-preview && touch dist-preview/index.html ;;
    esac`);
  stub("bin/npx", `
    echo baseline >> "$LOG"
    test -f marker && test -f ../core/marker && test -d node_modules`);
  stub("bin/node", `
    echo "$1" >> "$LOG"
    if [ "$1" = "$FAIL_CHECK" ]; then exit 7; fi`);
  stub("board/e2e/pc.sh", 'echo pc >> "$LOG"');
  fs.writeFileSync(root + "/log", "");
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

function run(input: string, fail = "") {
  // Launch away from the repo root to exercise relative archive resolution.
  const result = spawnSync("sh", ["../board/e2e/t60.sh", "out", input], {
    cwd: root + "/bin", encoding: "utf8",
    env: { ...process.env, PATH: root + "/bin:" + process.env.PATH, TMPDIR: root + "/tmp",
      LOG: root + "/log", FAIL_CHECK: fail },
  });
  expect(fs.readdirSync(root + "/tmp")).toEqual([]);
  return { ...result, log: fs.readFileSync(root + "/log", "utf8").trim() };
}

function rejected(input: string, reason: string) {
  const result = run(input);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain(reason);
  expect(result.stderr).toContain("git archive -o cap/main.tar main board core");
  expect(result.log).toBe("");
}

it("stops before installation for missing and incomplete commits", () => {
  rejected("missing-ref", "no commit missing-ref");
  rejected("HEAD^", "cannot archive board/ and core/");
});

it("rejects a corrupt archive", () => {
  fs.writeFileSync(root + "/bad.tar", "broken");
  rejected("bad.tar", "cannot extract archive bad.tar");
});

it.skipIf(process.getuid?.() === 0)("rejects unreadable files", () => {
  fs.chmodSync(root + "/base file.tar", 0);
  rejected("base file.tar", "cannot read archive");
});

it.each(["board", "core"])("rejects an archive containing only %s", dir => {
  git("archive", "-o", "partial.tar", "HEAD", dir);
  rejected("partial.tar", dir === "board" ? "lacks a core/" : "lacks a board/");
});

const steps = ["pnpm install", "pnpm run", "e2e/sample-check.mjs", "baseline", "e2e/t60-check.mjs", "pc", "pnpm exec"].join("\n");
it.each(["relative", "absolute", "commit"])("runs all steps with a valid %s baseline", kind => {
  const input = kind === "commit" ? git("rev-parse", "HEAD") : (kind === "absolute" ? root + "/" : "") + "base file.tar";
  const result = run(input);
  expect(result.status, result.stderr).toBe(0);
  expect(result.log).toBe(steps);
  expect(fs.existsSync(root + "/out/preview/index.html")).toBe(true);
});

it("keeps collecting evidence and fails the job when the browser comparison fails", () => {
  const result = run("base file.tar", "e2e/t60-check.mjs");
  expect(result.status).toBe(1);
  expect(result.log).toBe(steps);
  expect(result.stdout).toContain("sample 0, main built 0, t60-check 7, pc.sh 0, preview 0");
});
