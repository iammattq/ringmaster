// T252: the switcher's blue mark counts only the Your work items the designer hasn't viewed. The board's "viewed" action
// keeps their ids in the project's state folder (one file the laptop and the phone share); alerts() skips them; a new
// item, not yet viewed, lights the mark again. A member waiting on the designer no longer lights it (not a Your work card).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "t252-"));
process.env.RINGMASTER_STATE_ROOT = dir + "/state";
process.env.RINGMASTER_CONFIG = dir + "/machine.json";
process.env.RINGMASTER_HARNESS = dir + "/h";
process.env.RINGMASTER_PROJECT = dir + "/none";
const { alerts, warmUp } = await import("../core/board/state.mjs");
const { apply, readViewed } = await import("../core/board/actions.mjs");
const { othersOf } = await import("../board/src/others");
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

let n = 0;
/** A project named p<n> with its queue as given; `put` rewrites a data file and moves its mtime on, so the count is read again. */
const project = (queue: object) => {
  const name = `p${++n}`, root = path.join(dir, name), rm = path.join(root, ".ringmaster");
  fs.mkdirSync(rm, { recursive: true });
  const put = (f: string, v: object) => {
    fs.writeFileSync(path.join(rm, f), JSON.stringify(v));
    const t = new Date(Date.now() + 1000 * ++n);
    fs.utimesSync(path.join(rm, f), t, t);
  };
  put("config.json", { name });
  put("decisions.json", queue);
  return { root, name, put };
};
const view = (root: string, ids: unknown) => apply(root, { kind: "viewed", ids });
const mark = (waiting: number) => othersOf([{ name: "here", root: "/h" }, { name: "other", root: "/o", waiting }] as never, "here")?.state;

describe("the viewed action (T252)", () => {
  it("keeps the ids that are on the queue, in the project's state folder, and nothing else", () => {
    const p = project({ decide: [{ id: "D1", q: "x" }], look: [], run: [{ id: "R1", what: "cut" }] });
    expect(view(p.root, ["D1", "nope"])).toBe("");
    expect([...readViewed(p.name).keys()]).toEqual(["D1"]);
    expect(fs.existsSync(path.join(dir, "state", p.name, "viewed.json"))).toBe(true);
    expect(view(p.root, ["R1"])).toBe("");
    expect([...readViewed(p.name).keys()].sort()).toEqual(["D1", "R1"]);
  });
  it("drops an id once its item has left the queue", () => {
    const p = project({ decide: [{ id: "D1", q: "x" }, { id: "D2", q: "y" }], look: [] });
    view(p.root, ["D1"]);
    p.put("decisions.json", { decide: [{ id: "D2", q: "y" }], look: [] });
    view(p.root, ["D2"]);
    expect([...readViewed(p.name).keys()]).toEqual(["D2"]);
  });
  it("refuses ids that aren't a list of strings", () => {
    const p = project({ decide: [], look: [] });
    expect(view(p.root, "D1")).toMatch(/list/);
    expect(view(p.root, [1])).toMatch(/list/);
  });
});

describe("the mark counts only unviewed items (T252)", () => {
  it("an unviewed decide lights it; viewed, it falls back", () => {
    const p = project({ decide: [{ id: "D1", q: "x" }], look: [] });
    expect(alerts(p.root).waiting).toBe(1);
    expect(mark(alerts(p.root).waiting)).toBe("waiting");
    view(p.root, ["D1"]);
    expect(alerts(p.root).waiting).toBe(0);
    expect(mark(alerts(p.root).waiting)).toBe("idle");
  });
  it("a new item, not yet viewed, lights it again", () => {
    const p = project({ decide: [{ id: "D1", q: "x" }], look: [] });
    view(p.root, ["D1"]);
    expect(alerts(p.root).waiting).toBe(0);
    p.put("decisions.json", { decide: [{ id: "D1", q: "x" }, { id: "D2", q: "y" }], look: [] });
    expect(alerts(p.root).waiting).toBe(1);
  });
  it("an id that comes back (answered, cleared, asked again) is a newer item: the mark lights again", () => {
    const d1 = { id: "D1", title: "Merge T252?", q: "Merge?", branch: "feature/t252" };
    const p = project({ decide: [d1], look: [] });
    view(p.root, ["D1"]);
    expect(alerts(p.root).waiting).toBe(0);
    p.put("decisions.json", { decide: [], look: [] }); // cleared, no view since: viewed.json still names D1
    expect(alerts(p.root).waiting).toBe(0);
    p.put("decisions.json", { decide: [{ ...d1, q: "Merge, after the send-back?" }], look: [] });
    expect(alerts(p.root).waiting).toBe(1);
  });
  it("a read-only look, and the warm-up of one, count the same and leave viewed.json as it is (T912)", async () => {
    const p = project({ decide: [{ id: "D1", q: "x" }], look: [] }), here = project({ decide: [], look: [] });
    fs.writeFileSync(path.join(dir, "machine.json"), JSON.stringify({ projects: [p.root, here.root] }));
    const file = path.join(dir, "state", p.name, "viewed.json");
    view(p.root, ["D1"]);
    const was = fs.readFileSync(file, "utf8");
    p.put("decisions.json", { decide: [{ id: "D2", q: "y" }], look: [] });
    await warmUp(here.root, { readOnly: true });
    expect(alerts(p.root, { readOnly: true }).waiting).toBe(1);
    expect(fs.readFileSync(file, "utf8")).toBe(was);
    p.put("decisions.json", { decide: [{ id: "D2", q: "y" }], look: [] });
    await warmUp(here.root); // one that may write tidies it, as before
    expect(fs.readFileSync(file, "utf8")).not.toBe(was);
  });
  it("a read-only look in between, an idea press's, doesn't keep the next normal one from dropping what left (T912)", () => {
    const d1 = { id: "D1", q: "x" };
    const p = project({ decide: [d1], look: [] });
    view(p.root, ["D1"]);
    p.put("decisions.json", { decide: [], look: [] });
    expect(alerts(p.root, { readOnly: true }).waiting).toBe(0);
    expect(alerts(p.root).waiting).toBe(0);
    p.put("decisions.json", { decide: [d1], look: [] });
    expect(alerts(p.root).waiting).toBe(1);
  });
  it("the same item back word for word is still a new ask once it left: viewing anything in between drops the old one", () => {
    const d1 = { id: "D1", q: "x" };
    const p = project({ decide: [d1, { id: "D2", q: "y" }], look: [] });
    view(p.root, ["D1"]);
    p.put("decisions.json", { decide: [{ id: "D2", q: "y" }], look: [] });
    view(p.root, ["D2"]);
    p.put("decisions.json", { decide: [d1, { id: "D2", q: "y" }], look: [] });
    expect(alerts(p.root).waiting).toBe(1);
  });
  it("the same item back word for word, with nothing viewed in between: the mark relights (the poll dropped the old one)", () => {
    const d1 = { id: "D1", q: "x" };
    const p = project({ decide: [d1], look: [] });
    view(p.root, ["D1"]);
    expect(alerts(p.root).waiting).toBe(0);
    p.put("decisions.json", { decide: [], look: [] });
    expect(alerts(p.root).waiting).toBe(0); // a poll while it's gone
    p.put("decisions.json", { decide: [d1], look: [] });
    expect(alerts(p.root).waiting).toBe(1);
  });
  it("counts each unviewed item: two runs, one viewed, leaves one", () => {
    const p = project({ decide: [], look: [], run: [{ id: "R1", what: "a" }, { id: "R2", what: "b" }] });
    expect(alerts(p.root).waiting).toBe(2);
    view(p.root, ["R2"]);
    expect(alerts(p.root).waiting).toBe(1);
  });
  it("a member waiting on the designer no longer lights it; blocked still counts", () => {
    const p = project({ decide: [], look: [] });
    p.put("team-status.json", { people: [{ who: "eng1", now: "T1" }, { who: "eng2", now: "T2" }] });
    const at = new Date(Date.now() - 60 * 60_000).toISOString();
    const inbox = path.join(p.root, ".ringmaster", "inbox");
    fs.mkdirSync(inbox, { recursive: true });
    fs.writeFileSync(path.join(inbox, "eng1.jsonl"), JSON.stringify({ at, kind: "question", text: "which?" }) + "\n");
    fs.writeFileSync(path.join(inbox, "eng2.jsonl"), JSON.stringify({ at, kind: "blocked", text: "stuck" }) + "\n");
    expect(alerts(p.root)).toEqual({ waiting: 0, blocked: 1 });
  });
});
