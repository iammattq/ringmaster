// T597 item 8 (T580): the board's copy of the look gate (core/board/state.mjs, notify.mjs) shares the PM guard's rule
// (looks.mjs gateFailures): a look answered a bare Good whose card waits in the landing queue isn't hidden while it only
// reads stale; any other answer, or no queued card, hides it as before.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "t597b-"));
process.env.RINGMASTER_STATE_ROOT = dir + "/state";
process.env.RINGMASTER_CONFIG = dir + "/machine.json";
process.env.RINGMASTER_HARNESS = dir + "/h";
process.env.RINGMASTER_PROJECT = dir + "/none";
const { readState } = await import("../core/board/state.mjs");
const { gateFailures } = await import("../core/looks.mjs");
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v)); };

describe("8. the board hides a queued Good look by the guard's rule", () => {
  it("bare Good in the landing queue at a moved head: shown; Good with notes or no queued card: hidden", () => {
    const root = path.join(dir, "p1"), st = path.join(dir, "state", "p1");
    put(path.join(root, ".ringmaster/config.json"), { name: "p1", dataDir: ".ringmaster" });
    const git = (...a: string[]) => execFileSync("git", ["-C", root, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { encoding: "utf8" });
    git("init", "-q", "-b", "main");
    git("commit", "-q", "--allow-empty", "-m", "base");
    git("checkout", "-q", "-b", "feature/t7");
    git("commit", "-q", "--allow-empty", "-m", "the look's head");
    const checked = git("rev-parse", "HEAD").trim();
    git("commit", "-q", "--allow-empty", "-m", "T7 landing fix");
    put(path.join(root, "shot.png"), "after");
    put(path.join(root, "before.png"), "before");
    git("checkout", "-q", "main");
    put(path.join(root, ".ringmaster/decisions.json"), { decide: [], look: [{ id: "L7", title: "The header", branch: "feature/t7", verifiedAt: checked, screenshot: "shot.png", target: "before.png" }], run: [] });
    put(path.join(root, ".ringmaster/decisions-answers.json"), {});
    const held = (answer: string) => put(path.join(st, "held-merges.json"), [{ branch: "feature/t7", id: "L7", answers: { L7: answer }, on: "landing", at: new Date().toISOString() }]);

    const hidden = () => readState(root, { readOnly: true }).queue.hidden ?? {};
    expect(hidden().L7).toMatch(/^stale: /);
    held("Good");
    expect(hidden()).not.toHaveProperty("L7");
    expect(readState(root, { readOnly: true }).queue.look.map((l: { id: string }) => l.id)).toEqual(["L7"]);
    held("Good, but redo the gap");
    expect(hidden().L7).toMatch(/^stale: /);
    // the shared rule itself, by the project's own state folder
    held("Good");
    expect(gateFailures(JSON.parse(fs.readFileSync(path.join(root, ".ringmaster/decisions.json"), "utf8")), { root, seen: st + "/seen.json", state: st })).toEqual({});
  });
});
