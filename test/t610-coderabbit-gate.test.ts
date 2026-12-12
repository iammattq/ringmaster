// T610: a CodeRabbit check never holds or blocks a landing (D-crgate). checksState drops it in every bucket; the
// required checks and any other extra check count as before. The guard (core/merge.mjs, gate in core/pr.mjs) reads
// prChecks, so the prChecks case below is the landing queue's and `ringmaster land --direct`'s verdict too.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
// @ts-ignore
import { checksState, prChecks } from "../core/publish.mjs";

const check = (name: string, bucket: string) => ({ name, bucket, link: "" });
const required = [check("Test suite", "pass"), check("Private-data scan", "pass")];

describe("checksState ignores CodeRabbit (T610)", () => {
  it("CodeRabbit pending with both required checks passing reads pass", () => {
    expect(checksState([...required, check("CodeRabbit", "pending")])).toEqual({ state: "pass", failed: [], pending: [] });
  });

  it("CodeRabbit failing or cancelled reads pass", () => {
    expect(checksState([...required, check("CodeRabbit", "fail")])).toEqual({ state: "pass", failed: [], pending: [] });
    expect(checksState([...required, check("CodeRabbit", "cancel")])).toEqual({ state: "pass", failed: [], pending: [] });
  });

  it("CodeRabbit passing or skipped changes nothing", () => {
    expect(checksState([...required, check("CodeRabbit", "pass")]).state).toBe("pass");
    expect(checksState([...required, check("CodeRabbit", "skipping")]).state).toBe("pass");
  });

  it("matches the name in any case", () => {
    for (const name of ["coderabbit", "CODERABBIT", "CodeRabbit ", "Coderabbit"])
      expect(checksState([...required, check(name, "pending"), check(name, "fail")])).toEqual({ state: "pass", failed: [], pending: [] });
  });

  it("a required check pending or failing still reads pending or fail, CodeRabbit beside it or not", () => {
    const suite = check("Test suite", "pass");
    expect(checksState([suite, check("Private-data scan", "pending"), check("CodeRabbit", "pending")])).toEqual({ state: "pending", failed: [], pending: ["Private-data scan"] });
    expect(checksState([suite, check("Private-data scan", "fail"), check("CodeRabbit", "pass")])).toMatchObject({ state: "fail", failed: [{ name: "Private-data scan" }] });
    // a required check missing altogether still waits; CodeRabbit can't stand in for it
    expect(checksState([suite, check("CodeRabbit", "pass")])).toEqual({ state: "pending", failed: [], pending: ["Private-data scan"] });
  });

  it("a non-CodeRabbit extra check still counts: pending reads pending, failing reads fail", () => {
    expect(checksState([...required, check("CodeRabbit", "pending"), check("Lint", "pending")])).toEqual({ state: "pending", failed: [], pending: ["Lint"] });
    expect(checksState([...required, check("Lint", "fail")]).state).toBe("fail");
    // a name that only contains CodeRabbit is not CodeRabbit
    expect(checksState([...required, check("CodeRabbit mirror", "pending")])).toEqual({ state: "pending", failed: [], pending: ["CodeRabbit mirror"] });
  });
});

describe("prChecks, the guard's read, passes a PR whose CodeRabbit is stuck queued (T610)", () => {
  it("reads pass from gh's list with CodeRabbit pending and both required checks passed", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "t610-"));
    const gh = path.join(dir, "gh");
    const list = [...required, check("CodeRabbit", "pending")];
    fs.writeFileSync(gh, `#!/bin/sh\ncat <<'JSON'\n${JSON.stringify(list)}\nJSON\n`, { mode: 0o755 });
    try {
      expect(prChecks(gh, "owner/repo", 64)).toEqual({ state: "pass", failed: [], pending: [] });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
