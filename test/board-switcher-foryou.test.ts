// T159: another project with something in its For you stack shows the switcher's blue dot (state.mjs alerts feeds
// Project.waiting); the dot had only ever counted members at a prompt or past the 15-minute rule, never the stack.
// The shown project's own row keeps what it showed before (its stack is on the page): alerts(root, { stack: false }).
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
// @ts-expect-error plain module
import { alerts } from "../core/board/state.mjs";
import { othersOf } from "../board/src/others";

const dirs: string[] = [];
const git = (root: string, ...a: string[]) => execFileSync("git", ["-C", root, ...a], { encoding: "utf8" }).trim();
/** A project with a git repo (one commit on `main`), so a look can pass the gate; its queue and answers as given. */
const project = (queue: object, answers: object = {}) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "t159-"));
  dirs.push(root);
  fs.mkdirSync(path.join(root, ".ringmaster"));
  fs.writeFileSync(path.join(root, ".ringmaster", "config.json"), JSON.stringify({ name: "other" }));
  const put = (f: string, v: object) => fs.writeFileSync(path.join(root, ".ringmaster", f), JSON.stringify(v));
  put("decisions.json", queue);
  put("decisions-answers.json", answers);
  git(root, "init", "-q", "-b", "main");
  git(root, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "first");
  return { root, put, head: git(root, "rev-parse", "HEAD") };
};
/** A look that passes the gate (a screenshot newer than the head commit, a url target), or one that fails it. */
const look = (root: string, head: string, id: string, extra: object = {}, good = true) => {
  if (good) {
    const shot = path.join(root, `${id}.png`);
    fs.writeFileSync(shot, id);
    fs.utimesSync(shot, new Date(Date.now() + 5000), new Date(Date.now() + 5000));
  }
  return { id, what: "w", branch: "main", verifiedAt: head.slice(0, 8), screenshot: `${id}.png`, target: "https://x", ...extra };
};
const row = (a: { waiting: number }) => othersOf([{ name: "here", root: "/h" }, { name: "other", root: "/o", ...a }] as any, "here")?.state;
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

describe("the other projects' dot and the For you stack (T159)", () => {
  it("one decide in For you: waiting 1, and the mark is the blue burst", () => {
    const a = alerts(project({ decide: [{ id: "D1", q: "which?" }], look: [] }).root);
    expect(a.waiting).toBe(1);
    expect(row(a)).toBe("waiting");
  });
  it("nothing in For you, or only an answered item: no waiting, no dot", () => {
    expect(alerts(project({ decide: [], look: [] }).root).waiting).toBe(0);
    const a = alerts(project({ decide: [{ id: "D1", q: "x" }], look: [] }, { D1: "yes" }).root);
    expect(a.waiting).toBe(0);
    expect(row(a)).toBe("idle");
  });
  it("a look paired with its decide by `for` is one slot with it", () => {
    const p = project({ decide: [{ id: "D1", q: "x" }], look: [] });
    p.put("decisions.json", { decide: [{ id: "D1", q: "x" }], look: [look(p.root, p.head, "L1", { for: "D1" })] });
    expect(alerts(p.root).waiting).toBe(1);
  });
  it("a look that passes the gate counts alone; one that fails it is not counted", () => {
    const p = project({});
    p.put("decisions.json", { decide: [], look: [look(p.root, p.head, "L1")] });
    expect(alerts(p.root).waiting).toBe(1);
    const q = project({});
    q.put("decisions.json", { decide: [], look: [look(q.root, q.head, "L1", { screenshot: "missing.png" }, false)] });
    expect(alerts(q.root).waiting).toBe(0);
  });
  it("a run counts", () => {
    expect(alerts(project({ decide: [], look: [], run: [{ id: "R1", what: "cut" }] }).root).waiting).toBe(1);
  });
  it("the shown project's own row doesn't count its For you stack", () => {
    const p = project({ decide: [{ id: "D1", q: "x" }], look: [], run: [{ id: "R1", what: "cut" }] });
    expect(alerts(p.root, { stack: false }).waiting).toBe(0);
    expect(alerts(p.root).waiting).toBe(2);
  });
  it("the count is kept until a queue file changes", () => {
    const p = project({ decide: [{ id: "D1", q: "x" }], look: [] });
    expect(alerts(p.root).waiting).toBe(1);
    p.put("decisions.json", { decide: [{ id: "D1", q: "x" }, { id: "D2", q: "y" }], look: [] });
    const t = new Date(Date.now() + 3000);
    fs.utimesSync(path.join(p.root, ".ringmaster", "decisions.json"), t, t);
    expect(alerts(p.root).waiting).toBe(2);
  });
});
