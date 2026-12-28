// `ringmaster shots` before a browser opens: the recipe's checks, the pictures it will write and where (board/e2e/shots.mjs,
// shots-recipe.mjs). The pictures themselves are taken on the PC.
// reads: board/e2e
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error a plain module
import { merge, outDir, parseRecipe, plan } from "../board/e2e/shots-recipe.mjs";

const root = path.resolve(__dirname, "..");
const frames = [{ name: "queued-list", steps: [{ click: "Queued" }] }];
const why = (raw: unknown) => { try { parseRecipe(raw); return ""; } catch (e) { return (e as Error).message; } };
const cli = (args: string[], env: Record<string, string> = {}) =>
  spawnSync(path.join(root, "bin/ringmaster"), ["shots", ...args], { encoding: "utf8", env: { ...process.env, HEAVY_OUT: "", ...env } });

describe("a recipe", () => {
  it("fills in the sample board, both widths and both modes", () => {
    const r = parseRecipe({ card: "T17", frames });
    expect([r.state, r.query, r.widths, r.modes]).toEqual(["sample", "", ["desktop", "phone"], ["light", "dark"]]);
  });
  it("takes every kind of step and target", () => {
    expect(why({ card: "T17", state: "ideas", patch: { next: [] }, query: "?tab=project", replies: { "/api/flow": {} }, widths: ["desktop", 402], frames: [{ name: "a", clip: ".flow-panel", only: ["402-dark"], steps: [
      { click: { role: "button", name: "Pause" } }, { click: { css: ".car" }, on: "phone" }, { hover: { text: "Queued" } }, { waitFor: { label: "Name" } }, { centre: { css: ".ring" } },
      { type: { into: { css: "#add-task-text" }, text: "hello" } }, { press: "Escape" }, { wait: 300 }, { station: 0 }, { add: "task" }] }] })).toBe("");
  });
  it("names the frame and the step, and says what is allowed", () => {
    const said = why({ card: "T17", colour: 1, frames: [{ name: "list", steps: [{ click: "Queued" }, { clik: "x" }, { wait: "1" }, { click: { role: "button" } }, { press: "Escape", on: "tablet" }] }, { name: "List-after", zip: 1 }] });
    expect(said).toContain('"colour" is not part of a recipe. Allowed: card, state');
    expect(said).toContain('frame 1 ("list"), step 2: a step is one of click, hover, waitFor, centre, type, press, wait, station, add');
    expect(said).toContain('frame 1 ("list"), step 3: "wait" takes milliseconds, 0 to 10000; got "1"');
    expect(said).toContain('frame 1 ("list"), step 4: "click" takes words on the page');
    expect(said).toContain('frame 1 ("list"), step 5: "on" is "phone" or "desktop"');
    expect(said).toContain('frame 2 ("List-after"): "zip" is not part of a frame');
    expect(said).toContain('frame 2 ("List-after"): "name" is lower-case words joined by dashes');
  });
  it("refuses what would break the pairs' names: before or after in a name, a name twice, a width or mode it doesn't know", () => {
    expect(why({ card: "T17", frames: [{ name: "list-before" }] })).toContain("--side adds them");
    expect(why({ card: "T17", frames: [{ name: "list" }, { name: "list" }] })).toContain("another frame has this name");
    expect(why({ card: "T17", widths: ["tablet"], frames })).toContain('"widths" is a list of "desktop" (1440), "phone" (390)');
    expect(why({ card: "T17", modes: ["dim"], frames })).toContain('"modes" is a list of "light" and "dark"');
    expect(why({ card: "T17", frames: [{ name: "a", only: ["tablet-dark"] }] })).toContain('"only" is a list of <width>-<mode>');
    expect(why({ card: "T17", state: "real", patch: {}, frames })).toContain('"real" has none');
    expect(why({ card: "T17", frames: [] })).toContain('"frames" is a list of at least one');
    expect(why([])).toContain("a recipe is a JSON object");
  });
});

describe("the pictures a recipe takes", () => {
  const r = parseRecipe({ card: "T17", frames: [{ name: "list" }, { name: "open", only: ["phone-dark"] }] });
  it("after: <frame>-<width>-<mode>.png, each frame at every width and mode, or its `only`", () => {
    expect(plan(r).map((s: { file: string }) => s.file)).toEqual(["list-desktop-light.png", "list-desktop-dark.png", "list-phone-light.png", "list-phone-dark.png", "open-phone-dark.png"]);
  });
  it("before: the same names with -before, which the done check and a look's --capture pair by", () => {
    expect(plan(r, "before").map((s: { file: string }) => s.file)).toEqual(plan(r).map((s: { file: string }) => s.file.replace(".png", "-before.png")));
    expect(() => plan(r, "main")).toThrow("--side is before or after");
  });
  it("a phone is 390 wide with a finger, a desktop 1440 with a mouse; a number is its own label", () => {
    expect(plan(r).filter((s: { mode: string }) => s.mode === "light").map((s: any) => [s.width, s.height, s.phone])).toEqual([[1440, 900, false], [390, 844, true]]);
    expect(plan(parseRecipe({ card: "T17", widths: [402], modes: ["dark"], frames }))[0]).toMatchObject({ width: 402, phone: true, file: "queued-list-402-dark.png" });
  });
  it("go to --out, else the job's HEAVY_OUT, else the card's report folder", () => {
    expect(outDir({ out: "/tmp/x", env: { HEAVY_OUT: "/h" }, tasks: "/p/tasks", card: "T17" })).toBe("/tmp/x");
    expect(outDir({ env: { HEAVY_OUT: "/h" }, tasks: "/p/tasks", card: "T17" })).toBe("/h");
    expect(outDir({ env: {}, tasks: "/p/tasks", card: "T17" })).toBe("/p/tasks/reports/T17");
    expect(() => outDir({ env: {}, tasks: "", card: "T17" })).toThrow("give --out");
  });
});

describe("a patch on the state", () => {
  it("goes deeper into objects, replaces lists and values, and removes a key on null", () => {
    expect(merge({ a: { b: 1, c: 2 }, list: [1, 2], gone: 1 }, { a: { c: 3, d: { e: 4 } }, list: [9], gone: null }))
      .toEqual({ a: { b: 1, c: 3, d: { e: 4 } }, list: [9] });
  });
});

describe("ringmaster shots --dry", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "shots-test-"));
  const write = (name: string, v: unknown) => { const f = path.join(tmp, name); fs.writeFileSync(f, JSON.stringify(v)); return f; };
  it("lists the pictures of the two recipes made from real per-card scripts (t1080.mjs, t1026.mjs), with no browser", () => {
    const a = cli([path.join(root, "test/fixtures/shots/t1080.json"), "--dry", "--out", tmp]);
    expect([a.status, a.stdout]).toEqual([0, `2 pictures into ${tmp}\nface-desktop-dark.png\nface-phone-light.png\n`]);
    const b = cli([path.join(root, "test/fixtures/shots/t1026.json"), "--dry", "--out", tmp, "--side", "before"]);
    expect([b.status, b.stdout]).toEqual([0, `2 pictures into ${tmp}\nideas-desktop-light-before.png\nideas-phone-light-before.png\n`]);
  });
  it("puts them in the job's HEAVY_OUT, and with neither in the project's tasks/reports/<card>", () => {
    const f = write("r.json", { card: "T17", modes: ["light"], widths: ["phone"], frames });
    expect(cli([f, "--dry"], { HEAVY_OUT: "/tmp/heavy-out" }).stdout).toBe("1 pictures into /tmp/heavy-out\nqueued-list-phone-light.png\n");
    const project = path.join(tmp, "proj");
    fs.mkdirSync(path.join(project, ".ringmaster"), { recursive: true });
    fs.writeFileSync(path.join(project, ".ringmaster/config.json"), JSON.stringify({ name: "proj" }));
    const r = spawnSync(path.join(root, "bin/ringmaster"), ["shots", f, "--dry"], { encoding: "utf8", cwd: tmp, env: { ...process.env, HEAVY_OUT: "", RINGMASTER_PROJECT: project } });
    expect(r.stdout.split("\n")[0]).toBe(`1 pictures into ${path.join(project, ".ringmaster/tasks/reports/T17")}`);
  });
  it("refuses a recipe that is wrong, a state that isn't there and a flag it doesn't know, each in a sentence", () => {
    const bad = cli([write("bad.json", { card: "T17", frames: [{ name: "a", steps: [{ tap: "x" }] }] }), "--dry", "--out", tmp]);
    expect(bad.status).toBe(2);
    expect(bad.stderr).toContain('frame 1 ("a"), step 1: a step is one of click');
    expect(cli([write("nostate.json", { card: "T17", state: "no-such-board", frames }), "--dry", "--out", tmp]).stderr).toContain("no fixture no-such-board.json in board/e2e/fixture");
    expect(cli([write("ok.json", { card: "T17", frames }), "--fast"]).stderr).toContain("don't know --fast");
    expect(cli([]).stderr).toContain("which recipe?");
  });
  it("without --dry, says which build is missing when the checkout has none", () => {
    const r = cli([write("ok2.json", { card: "T17", frames }), "--out", tmp, "--root", tmp]);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain(`no built board at ${path.join(tmp, "board/dist")}: build that checkout first`);
  });
});
