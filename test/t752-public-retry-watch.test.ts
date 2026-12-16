import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";

it("rings once per public retry even when pending falls between polls", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "t752-"));
  try {
    const state = dir + "/state", gh = dir + "/gh";
    fs.mkdirSync(state);
    fs.mkdirSync(dir + "/.ringmaster");
    fs.writeFileSync(dir + "/.ringmaster/config.json", JSON.stringify({ name: "proj", dataDir: ".ringmaster" }));
    fs.writeFileSync(dir + "/.ringmaster/team-status.json", JSON.stringify({ updated: new Date().toISOString(), people: [], done: [] }));
    fs.writeFileSync(gh, '#!/bin/sh\n[ "$1 $2" = "pr checks" ] || exit 1\ncat checks.json\n', { mode: 0o755 });
    const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("RINGMASTER_")));
    const env = { ...clean, RINGMASTER_PROJECT: dir, RINGMASTER_STATE: state, RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_TMP: dir + "/tmp", RINGMASTER_GH: gh };
    const poll = (checks: object[] | null) => {
      fs.writeFileSync(dir + "/checks.json", JSON.stringify(checks));
      return execFileSync("node", [path.resolve(__dirname, "../core/checkin.mjs"), "--ring"], { cwd: dir, env, encoding: "utf8" })
        .split("\n").filter(line => line.startsWith("release "));
    };
    poll(null);
    // Old records have no required list. A retry has the same name and run but a new job link.
    fs.writeFileSync(state + "/publishing.json", JSON.stringify({ "v0.9.0": { repo: "o/n", pr: 25, url: "https://github.com/o/n/pull/25" } }));
    const job = (id: number, bucket = "fail") => ({ name: "Test suite", bucket, link: "https://github.com/o/n/actions/runs/1/job/" + id });
    const scan = { name: "Private-data scan", bucket: "pass" };
    const failure = [expect.stringContaining("PR #25's checks failed")];
    expect(poll([job(1), scan])).toEqual(failure);
    expect(poll([scan, job(1)])).toEqual([]);
    expect(poll(null)).toEqual([]);
    expect(poll([job(1), scan])).toEqual([]);
    expect(poll([job(2), scan])).toEqual(failure);
    expect(poll([job(2), scan])).toEqual([]);
    expect(poll([job(2, "pending"), scan])).toEqual([]);
    expect(poll(null)).toEqual([]);
    expect(poll([job(2), scan])).toEqual(failure);
    expect(poll([job(3, "pass"), scan])).toEqual([expect.stringContaining("PR #25's checks passed")]);
    expect(poll([job(3, "pass"), scan])).toEqual([]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
