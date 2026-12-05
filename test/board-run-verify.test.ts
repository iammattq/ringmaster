// T434 (another project's T262, fix 5): R-T261-publish was answered Done and the preview never changed; the PM found out only
// by looking. A run item's `verify` runs in the project folder when the designer answers Done on the board, off the
// request path: a pass adds nothing, a failure or a timeout rings the PM at once and logs a run-verify-failed incident.
// The answer is recorded either way.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "t434-"));
process.env.RINGMASTER_STATE_ROOT = dir + "/state";
process.env.RINGMASTER_CONFIG = dir + "/machine.json";
process.env.RINGMASTER_HARNESS = dir + "/h";
process.env.RINGMASTER_PROJECT = dir + "/none";
const { apply, verifiesSettled, verifyRun, VERIFY_SECS } = await import("../core/board/actions.mjs");
const { projectPaths } = await import("../core/paths.mjs");
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

let n = 0;
const roots: string[] = [];
/** A registered project (its bell lines go to its data folder) with these run items on its queue. */
const project = (run: object[]) => {
  const root = path.join(dir, `p${++n}`);
  const data = path.join(root, ".ringmaster");
  fs.mkdirSync(data, { recursive: true });
  const put = (f: string, v: object) => fs.writeFileSync(path.join(data, f), JSON.stringify(v));
  put("config.json", { name: path.basename(root) });
  put("decisions.json", { decide: [], look: [], run });
  roots.push(root);
  fs.writeFileSync(dir + "/machine.json", JSON.stringify({ projects: roots }));
  const lines = (f: string) => { try { return fs.readFileSync(path.join(data, f), "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } };
  return {
    root,
    bells: () => lines("bell.jsonl"),
    incidents: () => lines("metrics/events.jsonl").filter(e => e.kind === "incident"),
    answers: () => JSON.parse(fs.readFileSync(path.join(data, "decisions-answers.json"), "utf8")),
  };
};
const R = (extra: object = {}) => ({ id: "R-pub", title: "Publish the study", what: "Publish it.", commands: ["ringmaster previews publish x study"], ...extra });

describe("a run item's verify on Done (T434)", () => {
  it("passes: the answer rings as today and nothing else is written", async () => {
    const p = project([R({ verify: "test -d .ringmaster" })]);
    expect(apply(p.root, { kind: "answer", id: "R-pub", text: "Done" })).toBe("");
    await verifiesSettled();
    expect(p.answers()).toEqual({ "R-pub": "Done" });
    expect(p.bells().map(b => b.kind)).toEqual(["answer"]);
    expect(p.incidents()).toEqual([]);
  });

  it("runs in the project folder", async () => {
    const p = project([R({ verify: "pwd > where.txt" })]);
    apply(p.root, { kind: "answer", id: "R-pub", text: "Done" });
    await verifiesSettled();
    expect(fs.readFileSync(path.join(p.root, "where.txt"), "utf8").trim()).toBe(fs.realpathSync(p.root));
  });

  it("fails: rings the PM with its first line of output and logs a run-verify-failed incident; the answer stands", async () => {
    const p = project([R({ verify: "echo; echo 'game.js is older than the bundle' >&2; echo second; exit 3" })]);
    expect(apply(p.root, { kind: "answer", id: "R-pub", text: "Done" })).toBe("");
    await verifiesSettled();
    expect(p.answers()).toEqual({ "R-pub": "Done" });
    const [answer, failed] = p.bells();
    expect(answer).toMatchObject({ kind: "answer", id: "R-pub", text: "Done" });
    expect(failed).toMatchObject({ kind: "run-verify-failed", id: "R-pub", text: "R-pub answered Done, but its check failed: game.js is older than the bundle" });
    expect(p.incidents()).toEqual([expect.objectContaining({ area: "harness", type: "run-verify-failed", what: failed.text })]);
  });

  it("fails silently (no output): says its exit code", async () => {
    const p = project([R({ verify: "false" })]);
    apply(p.root, { kind: "answer", id: "R-pub", text: "Done: ran it" });
    await verifiesSettled();
    expect(p.bells().at(-1).text).toBe("R-pub answered Done, but its check failed: exit 1");
  });

  it("times out: the process group is killed, the PM rung and the incident logged", async () => {
    expect(VERIFY_SECS).toBe(30);
    const p = project([R({ verify: "echo started; sleep 20" })]);
    const t = Date.now();
    const r = await verifyRun(projectPaths(p.root), R({ verify: "echo started; sleep 20" }), 1);
    expect(Date.now() - t).toBeLessThan(10_000);
    expect(r).toEqual({ ok: false, line: "timed out after 1 s (started)" });
    expect(p.bells()).toEqual([expect.objectContaining({ kind: "run-verify-failed", text: "R-pub answered Done, but its check failed: timed out after 1 s (started)" })]);
    expect(p.incidents()).toHaveLength(1);
  });

  it("a missing project folder rings once and logs one incident (spawn's error, then its close)", async () => {
    const p = project([]);
    const gone = path.join(p.root, "gone");
    // registered too, so its bell line goes to the data folder (bellFile reads the registry by project folder)
    fs.writeFileSync(dir + "/machine.json", JSON.stringify({ projects: [...roots, gone] }));
    const r = await verifyRun({ ...projectPaths(p.root), project: gone }, R({ verify: "true" }));
    await new Promise(res => setTimeout(res, 200)); // a second fail() would land here
    expect(r.ok).toBe(false);
    expect(r.line).toMatch(/^couldn't start it \(/);
    expect(p.bells()).toHaveLength(1);
    expect(p.incidents()).toHaveLength(1);
  });

  it("a long first line is cut to 200 characters in the bell line and the incident", async () => {
    const p = project([]);
    const r = await verifyRun(projectPaths(p.root), R({ verify: "printf 'x%.0s' $(seq 500); exit 1" }));
    expect(r.line).toHaveLength(200);
    expect(r.line.endsWith("…")).toBe(true);
    expect(p.bells()[0].text).toBe(`R-pub answered Done, but its check failed: ${r.line}`);
    expect(p.incidents()[0].what).toBe(p.bells()[0].text);
  });

  it("doesn't hold the answer up: apply returns before the check ends", async () => {
    const p = project([R({ verify: "sleep 1; false" })]);
    const t = Date.now();
    expect(apply(p.root, { kind: "answer", id: "R-pub", text: "Done" })).toBe("");
    expect(Date.now() - t).toBeLessThan(800);
    expect(p.bells().map(b => b.kind)).toEqual(["answer"]);
    await verifiesSettled();
    expect(p.bells().map(b => b.kind)).toEqual(["answer", "run-verify-failed"]);
  });

  it("runs only on Done: another option, or a withdrawal, runs nothing", async () => {
    const p = project([R({ verify: "false", options: ["Done", "Can't"] })]);
    apply(p.root, { kind: "answer", id: "R-pub", text: "Can't" });
    apply(p.root, { kind: "answer", id: "R-pub", text: "" });
    await verifiesSettled();
    expect(p.bells().map(b => b.kind)).toEqual(["answer", "answer"]);
    expect(p.incidents()).toEqual([]);
  });

  it("a run item without verify behaves as today", async () => {
    const p = project([R()]);
    expect(apply(p.root, { kind: "answer", id: "R-pub", text: "Done" })).toBe("");
    await verifiesSettled();
    expect(p.answers()).toEqual({ "R-pub": "Done" });
    expect(p.bells()).toEqual([expect.objectContaining({ kind: "answer", id: "R-pub", text: "Done" })]);
    expect(p.incidents()).toEqual([]);
  });
});
