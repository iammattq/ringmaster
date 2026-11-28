// T296: Not now on a warning clears the project's red mark in the switcher menu (and beside the switcher) at the board's
// next poll. alerts() had counted watch.json's runs raw, so a dismissed alarm kept the mark until the watchdog's next
// pass rewrote watch.json (up to 5 minutes). It now reads the same list as the board's warning cards (state.mjs
// shownAlarms): the alarms less the dismissed ones.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

// an empty machine (no other projects for readState to read) and a state root of its own, set before the modules load
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "t296-"));
process.env.RINGMASTER_STATE_ROOT = dir + "/state";
process.env.RINGMASTER_CONFIG = dir + "/machine.json";
process.env.RINGMASTER_HARNESS = dir + "/h";
process.env.RINGMASTER_PROJECT = dir + "/none";
const { alerts, readState } = await import("../core/board/state.mjs");
const { apply } = await import("../core/board/actions.mjs");
const { createElement } = await import("../board/node_modules/react");
const { renderToStaticMarkup } = await import("../board/node_modules/react-dom/server");
const { RowMarks } = await import("../board/src/ly1/Switcher");
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

let n = 0;
/** A project whose watchdog has raised the given alarms. */
const project = (runs: object[]) => {
  const root = path.join(dir, `p${++n}`);
  const data = path.join(root, ".ringmaster");
  fs.mkdirSync(path.join(data, "inbox"), { recursive: true });
  const put = (f: string, v: object | string) => fs.writeFileSync(path.join(data, f), typeof v === "string" ? v : JSON.stringify(v));
  put("config.json", { name: path.basename(root) });
  put("watch.json", { at: "2026-11-28T10:28:00-05:00", runs });
  return { root, put, read: (f: string) => JSON.parse(fs.readFileSync(path.join(data, f), "utf8")) };
};
const redMark = (blocked: number) => renderToStaticMarkup(createElement(RowMarks, { p: { name: "sample-app", root: "/p", waiting: 0, blocked } as any })).includes('data-status="blocked"');
const silent = { id: "W-eng5", title: "eng5 silent 15 min: check its window" };

describe("a dismissed warning leaves the project menu (T296)", () => {
  it("one alarm: blocked 1 and the red mark; Not now on it: blocked 0 and no mark, before the watchdog runs again", () => {
    const p = project([silent]);
    expect(alerts(p.root).blocked).toBe(1);
    expect(redMark(alerts(p.root).blocked)).toBe(true);
    expect(apply(p.root, { kind: "dismiss", id: "W-eng5" })).toBe("");
    expect(p.read("watch.json").runs).toHaveLength(1); // the watchdog hasn't rewritten it yet
    expect(alerts(p.root).blocked).toBe(0);
    expect(redMark(alerts(p.root).blocked)).toBe(false);
  });
  it("the board's warning list and alerts() agree", () => {
    const p = project([silent, { id: "W-tmp", title: "/tmp is 82% full" }]);
    apply(p.root, { kind: "dismiss", id: "W-eng5" });
    const shown = readState(p.root, { readOnly: true }).watch.runs.map((r: { id: string }) => r.id);
    expect(shown).toEqual(["W-tmp"]);
    expect(alerts(p.root).blocked).toBe(shown.length);
  });
  it("an alarm whose title changes after the dismissal brings the mark back", () => {
    const p = project([silent]);
    apply(p.root, { kind: "dismiss", id: "W-eng5" });
    expect(alerts(p.root).blocked).toBe(0);
    p.put("watch.json", { runs: [{ id: "W-eng5", title: "eng5 stopped" }] });
    expect(alerts(p.root).blocked).toBe(1);
  });
  it("an alarm that can't be dismissed keeps its mark", () => {
    const p = project([{ ...silent, dismiss: false }]);
    expect(apply(p.root, { kind: "dismiss", id: "W-eng5" })).toMatch(/can't be dismissed/);
    p.put("watch-dismissed.json", [{ id: "W-eng5", title: silent.title }]);
    expect(alerts(p.root).blocked).toBe(1);
  });
  it("a blocked member still marks after the alarms are dismissed", () => {
    const p = project([silent]);
    apply(p.root, { kind: "dismiss", id: "W-eng5" });
    p.put("team-status.json", { people: [{ who: "eng1", now: "T1 step 2" }] });
    p.put("inbox/eng1.jsonl", JSON.stringify({ at: new Date().toISOString(), kind: "blocked", text: "eng1: no PC" }) + "\n");
    expect(alerts(p.root).blocked).toBe(1);
    expect(redMark(alerts(p.root).blocked)).toBe(true);
  });
});
