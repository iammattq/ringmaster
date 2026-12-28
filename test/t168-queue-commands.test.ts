// T168: commands for what the PM hand-edited in decisions.json (v0.11.0 review, finding 3): `ringmaster show <id>`,
// `ringmaster looks edit <id> --title/--what`, and the Stop guard's line for a release-go answer naming the tag command.
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { BIN, data, env, guard, read, write } from "./helpers/harness";

const run = (...a: string[]) => spawnSync(BIN, a, { env: env(), encoding: "utf8" });
const look = { id: "L7", title: "The strip", what: "Swipe the strip", link: "http://x", branch: "feature/t7", screenshot: "shots/a.png", target: "shots/b.png", verifiedAt: "abc1234567", kind: "fix" };

describe("ringmaster show (T168)", () => {
  it("prints one item of any kind as JSON, its answer on stderr", () => {
    write(data("decisions.json"), { decide: [{ id: "D1", title: "Which?", q: "?", rec: "A", options: ["A", "B"] }], look: [look], run: [{ id: "R-cut-v0.12.0", title: "Cut v0.12.0", commands: ["git tag v0.12.0"] }] });
    write(data("decisions-answers.json"), { "R-cut-v0.12.0": "go" });
    let r = run("show", "L7");
    expect(r.status, r.stderr).toBe(0);
    expect(JSON.parse(r.stdout)).toEqual(look);
    expect(r.stderr).toContain("L7: a look item; no answer yet");
    r = run("show", "R-cut-v0.12.0");
    expect(JSON.parse(r.stdout).commands).toEqual(["git tag v0.12.0"]);
    expect(r.stderr).toContain(`the designer's answer: "go"`);
    expect(JSON.parse(run("show", "D1").stdout).rec).toBe("A");
  });

  it("finds it whatever the file's shape: another list's key, or a list at the top; says so when it isn't there", () => {
    write(data("decisions.json"), { decide: [], extra: [{ id: "X1", title: "odd" }], note: "a string" });
    expect(JSON.parse(run("show", "X1").stdout)).toEqual({ id: "X1", title: "odd" });
    write(data("decisions.json"), [{ id: "D9", title: "flat" }]);
    expect(JSON.parse(run("show", "D9").stdout).title).toBe("flat");
    const r = run("show", "D404");
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("D404 isn't on the queue");
    expect(run("show").status).toBe(2);
  });
});

describe("ringmaster looks edit (T168)", () => {
  it("rewords a look's title and what, nothing else", () => {
    write(data("decisions.json"), { decide: [], look: [look, { ...look, id: "L8" }], run: [] });
    const r = run("looks", "edit", "L7", "--title", "The swipe strip", "--what", "Swipe left on the strip: it moves one card");
    expect(r.status, r.stderr).toBe(0);
    const q = read(data("decisions.json"));
    expect(q.look[0]).toEqual({ ...look, title: "The swipe strip", what: "Swipe left on the strip: it moves one card" });
    expect(q.look[1]).toEqual({ ...look, id: "L8" });
    // one field alone
    expect(run("looks", "edit", "L7", "--what", "Only this").status).toBe(0);
    expect(read(data("decisions.json")).look[0]).toMatchObject({ title: "The swipe strip", what: "Only this", verifiedAt: "abc1234567", branch: "feature/t7", screenshot: "shots/a.png" });
  });

  it("refuses any other field, no field, an empty one, or an id that isn't a look", () => {
    write(data("decisions.json"), { decide: [{ id: "D1", title: "?" }], look: [look], run: [] });
    const before = read(data("decisions.json"));
    let r = run("looks", "edit", "L7", "--branch", "feature/other");
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('only --title and --what change (not "--branch")');
    expect(run("looks", "edit", "L7", "--verifiedAt", "x").status).toBe(2);
    r = run("looks", "edit", "L7");
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("say what changes");
    expect(run("looks", "edit", "L7", "--title", " ").stderr).toContain("--title needs words");
    expect(run("looks", "edit", "L7", "--title").stderr).toContain("--title needs its words");
    // a flag where the words should be: refused, not taken as the title
    r = run("looks", "edit", "L7", "--title", "--what", "x");
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("--title needs its words");
    r = run("looks", "edit", "D1", "--title", "x");
    expect(r.stderr).toContain("D1 isn't a look on the queue (it's another kind of item)");
    expect(read(data("decisions.json"))).toEqual(before);
  });
});

describe("the Stop guard's release-go line (T168)", () => {
  it("names the Cut item's tag command and then ringmaster release tagged; other answers keep the usual line", () => {
    const cmd = "git -C /p tag -a v0.12.0 abc123 -m 'v0.12.0\n\nnotes' && git -C /p push origin v0.12.0";
    write(data("decisions.json"), { decide: [], look: [], run: [{ id: "R-cut-v0.12.0", title: "Cut v0.12.0", what: "notes", commands: [cmd] }] });
    write(data("decisions-answers.json"), { "R-cut-v0.12.0": "go", D2: "Blue" });
    const g = guard({});
    expect(g).toContain(`The designer answered R-cut-v0.12.0 (Cut v0.12.0): "go". If it's a go, run its tag command:\n${cmd}\nthen ringmaster release tagged v0.12.0`);
    expect(g).toContain('The designer answered on the board: D2 "Blue". Now: act on D2, then ringmaster answer D2.');
    expect(g).not.toMatch(/on the board: [^.]*R-cut/);
  });

  it("a Cut answer whose item is gone says so", () => {
    write(data("decisions-answers.json"), { "R-cut-v0.12.0": "go" });
    const g = guard({});
    expect(g).toContain("run its tag command (R-cut-v0.12.0 isn't on the queue any more to read it from), then ringmaster release tagged v0.12.0");
    expect(g).not.toContain("The designer answered on the board");
  });
});
