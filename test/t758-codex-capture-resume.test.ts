import fs from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";
import { dir, read } from "./helpers/agy-member";
import { fakePc, run } from "./helpers/codex-member";

function captures() {
  const pc = fakePc();
  let n = 0;
  return (flags: string, script: string, conversation = "thread-new") => {
    const word = "request" + ++n + ".txt";
    const job = `ringmaster heavy t235 --kind capture --on pc ${flags} sh -ec 'cd "$HEAVY_OUT"; ${script}'`;
    const args = n === 1 ? [] : ["--conversation", conversation];
    const r = run([...args, "--", "DO: touch " + word], { ...pc, FAKE_MODE: "heavy", FAKE_HEAVY: job, FAKE_FILES: word });
    expect(r.status, r.stderr + r.stdout).toBe(0);
    const seen = fs.readFileSync(dir + "/heavy-seen.txt", "utf8");
    const log = [...seen.matchAll(/Its whole output: (.+?\/output\.log)\./g)].at(-1)![1];
    const folder = path.dirname(log);
    const output = fs.readFileSync(log, "utf8");
    const files = folder + "/files";
    expect(seen, output).toContain(files);
    return { log, output, files, result: folder + "/result.json" };
  };
}

it("resumes a cut-off capture across launcher runs and skips the retained shot", { timeout: 30000 }, () => {
  const capture = captures();
  const first = capture("--out shots --limit 0.016", "echo original > a.png; sleep 10");
  expect(first.output).toContain("cut off: 1 file kept");
  expect(fs.readdirSync(first.files)).toEqual(["a.png"]);
  const result = read(first.result);
  expect(result).toMatchObject({ ran: false, filesReturned: true });
  const retry = capture("--out shots --resume", 'if test -f a.png; then echo skipped-a; else echo retaken > a.png; fi; echo next > b.png');
  expect(retry.output).toContain("skipped-a");
  expect(retry.output).toContain("2 of 24 pictures");
  expect(fs.readdirSync(retry.files).sort()).toEqual(["a.png", "b.png"]);
  expect(fs.readFileSync(retry.files + "/a.png", "utf8")).toBe("original\n");
  expect(read(retry.result)).toMatchObject({ ran: true, code: 0, filesReturned: true });
  expect(retry.log).not.toBe(first.log);
  expect(fs.readFileSync(first.log, "utf8")).toBe(first.output);
  expect(read(first.result)).toEqual(result);
  expect(fs.readdirSync(first.files)).toEqual(["a.png"]);
});

it("continues from the latest interruption without changing either earlier set", { timeout: 45000 }, () => {
  const capture = captures();
  const one = capture("--out shots --limit 0.016", "mkdir nested; echo one > nested/a.png; sleep 10");
  const two = capture("--resume --out ./shots --limit 0.016", "test -f nested/a.png; echo two > b.png; sleep 10");
  expect(two.output).toContain("cut off: 1 file kept");
  expect(two.output).toContain("2 of 24 pictures");
  const three = capture("--out shots --resume", "test -f nested/a.png; test -f b.png; echo three > c.png");
  expect(three.output).toContain("3 of 24 pictures");
  expect(fs.readFileSync(three.files + "/nested/a.png", "utf8")).toBe("one\n");
  expect(fs.readdirSync(one.files)).toEqual(["nested"]);
  expect(fs.readdirSync(two.files).sort()).toEqual(["b.png", "nested"]);
  expect(fs.readdirSync(three.files).sort()).toEqual(["b.png", "c.png", "nested"]);
});

it("isolates another destination and a reused slot, and a fresh capture resets the set", { timeout: 60000 }, () => {
  const capture = captures();
  const first = capture("--out shots --limit 0.016", "echo old > old.png; sleep 10");
  expect(first.output).toContain("cut off: 1 file kept");
  const script = "test ! -e old.png; echo new > new.png";
  const other = capture("--out other --resume", script);
  const reused = capture("--out shots --resume", script, "thread-other");
  const fresh = capture("--out shots", script);
  expect(fresh.output).not.toContain("nothing to resume from");
  expect(fs.readdirSync(fresh.files)).toEqual(["new.png"]);
  const reset = capture("--out shots --resume", script);
  for (const job of [other, reused, reset]) {
    expect(job.output.match(/nothing to resume from/g)).toHaveLength(1);
    expect(fs.readdirSync(job.files)).toEqual(["new.png"]);
  }
  expect(fs.readdirSync(first.files)).toEqual(["old.png"]);
});

it("warns once and runs normally after an empty recovery", { timeout: 30000 }, () => {
  const capture = captures();
  const first = capture("--out shots --limit 0.016", "sleep 10");
  expect(fs.readdirSync(first.files)).toEqual([]);
  const retry = capture("--out shots --resume", "echo done > done.png");
  expect(retry.output.match(/nothing to resume from/g)).toHaveLength(1);
  expect(fs.readdirSync(retry.files)).toEqual(["done.png"]);
});
