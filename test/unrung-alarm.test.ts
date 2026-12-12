// T124: the watchdog raises one alarm (watch.json, W-unrung) for the designer's answers the doorbell has left unrung for
// 5 minutes, and drops it once each has rung or been answered. At 11:05 on 2026-11-24 a harness sync unloaded the
// doorbell and answers sat unrung for 15 minutes with nothing saying so.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { CORE, data, env, read, state, write } from "./helpers/harness";

const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const bell = (...lines: object[]) => fs.appendFileSync(data("bell.jsonl"), lines.map(l => JSON.stringify(l) + "\n").join(""));
const answer = (id: string, text: string, min: number) => ({ v: 1, at: ago(min), kind: "answer", id, text });
const tick = (...a: string[]) => {
  const r = spawnSync("node", [CORE + "/watchdog.mjs", ...a], { env: env({ HEAVY_LOCK_DIR: state + "/locks" }), encoding: "utf8" });
  expect(r.status, r.stderr).toBe(0);
  return a.includes("--dry") ? JSON.parse(r.stdout) : read(data("watch.json"));
};
const unrung = (w: { runs: { id: string }[] }) => w.runs.filter(r => r.id === "W-unrung");
// T614: an answer alarms only while its item is still on the queue
const queue = (...ids: string[]) => write(data("decisions.json"), { decide: ids.map(id => ({ id, title: id })), look: [], run: [] });

describe("the watchdog: answers left unrung", () => {
  it("raises one alarm for every answer unrung 5 minutes or more, naming each, oldest first", () => {
    write(data("decisions-answers.json"), { "L-T118": "Good", "D-T112drawer": "A", "D-new": "Merge" });
    queue("L-T118", "D-T112drawer", "D-new");
    bell(answer("D-T112drawer", "A", 16), answer("L-T118", "Good", 15), answer("D-new", "Merge", 2));
    const w = tick();
    const a = unrung(w);
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ id: "W-unrung", auto: "watchdog", snooze: "unrung answers" });
    // the 2-minute-old answer isn't late yet
    expect(a[0].title).toBe("2 answers unrung 16 min: D-T112drawer, L-T118");
    expect(a[0].what).toContain("restart the PM");
  });

  it("no alarm for answers rung (this text), held by a routine act, withdrawn, or a permission item's", () => {
    write(data("decisions-answers.json"), { D1: "Merge", L2: "Good", D3: " ", P4: "Allow" });
    write(data("decisions.json"), { decide: [{ id: "D1" }, { id: "L2" }, { id: "D3" }], look: [], run: [{ id: "P4", auto: "permission" }] });
    bell(answer("D1", "Merge", 20), answer("L2", "Good", 20), answer("P4", "Allow", 20));
    write(state + "/bell-rung.json", { D1: "Merge" });
    write(state + "/bell-pending.json", [{ at: ago(20), act: { answers: [["L2", "Good"]] } }]);
    expect(unrung(tick("--dry"))).toEqual([]);
    // a changed answer (new text, not yet rung) is a new one
    write(data("decisions-answers.json"), { D1: "Needs work" });
    bell(answer("D1", "Needs work", 6));
    expect(unrung(tick("--dry"))[0].title).toBe("An answer unrung 6 min: D1");
  });

  it("goes once the doorbell rings it or the PM answers it", () => {
    write(data("decisions-answers.json"), { "L-T93": "Good", "D-T88m": "Merge" });
    queue("L-T93", "D-T88m");
    bell(answer("L-T93", "Good", 10), answer("D-T88m", "Merge", 10));
    expect(unrung(tick())).toHaveLength(1);
    // the doorbell rings one; the alarm names only the other
    write(state + "/bell-rung.json", { "L-T93": "Good" });
    expect(unrung(tick())[0].title).toBe("An answer unrung 10 min: D-T88m");
    // the PM answers the other (ringmaster answer takes it out of decisions-answers.json)
    write(data("decisions-answers.json"), { "L-T93": "Good" });
    expect(unrung(tick())).toEqual([]);
  });

  it("no alarm for an id with no answer line in the bell: a release go waits in decisions-answers.json until its tag", () => {
    // the board's release go: answers["R-cut-<v>"] = "Release", rung as its own bell line, cleared only once tagged
    write(data("decisions-answers.json"), { "R-cut-0.9.0": "Release" });
    bell({ v: 1, at: ago(30), kind: "release-go", version: "0.9.0", count: 4, text: "Release 0.9.0" });
    const t = (Date.now() - 30 * 60_000) / 1000;
    fs.utimesSync(data("decisions-answers.json"), t, t);
    expect(unrung(tick("--dry"))).toEqual([]);
    // beside it, a real answer left unrung still alarms, naming only itself
    write(data("decisions-answers.json"), { "R-cut-0.9.0": "Release", "L-T120": "Good" });
    queue("R-cut-0.9.0", "L-T120");
    bell(answer("L-T120", "Good", 8));
    expect(unrung(tick("--dry"))[0].title).toBe("An answer unrung 8 min: L-T120");
  });
});
