// T239 (finding 4 of the v0.16.0 PM review): an agy member's blocker kept the Stop guard sending the PM back after its
// card was parked, and the guard asked for SendMessage, which an agy member doesn't have.
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { data, guard, state, write } from "./helpers/harness";

const ago = (m: number) => new Date(Date.now() - m * 60000).toISOString();
const blocked = (who: string, text: string) => write(data(`inbox/${who}.jsonl`), JSON.stringify({ at: ago(5), kind: "blocked", text }) + "\n");
const board = (people: object[]) => write(data("team-status.json"), { updated: new Date().toISOString(), people });
const sessions = (last: object) => { fs.mkdirSync(state, { recursive: true }); write(state + "/sessions.json", { members: [], last }); };

describe("an agy member's blocker in the Stop guard (T239)", () => {
  it("is raised while its card is on a task, without SendMessage; parked or with no now, it is dealt with", () => {
    sessions({ eng1: { session: "s", branch: "feature/t236-x", agent: "agy" } });
    blocked("eng1", "the guard refuses invoke_subagent");
    board([{ who: "eng1", now: "T236: the image test" }]);
    const out = guard({});
    expect(out).toContain('eng1 is blocked (5m ago): "the guard refuses invoke_subagent". Answer each with ringmaster reply <member> "<answer>" (it says if anything more is needed).');
    expect(out).not.toContain("SendMessage");
    board([{ who: "eng1", now: "T236: the image test", park: "on D-T236stop" }]);
    expect(guard({})).not.toContain("eng1 is blocked");
    board([{ who: "eng1" }]);
    expect(guard({})).not.toContain("eng1 is blocked");
  });

  it("a Claude member's blocker is raised parked or not, with the reply alone too (T1036); mixed, both are named", () => {
    sessions({ eng1: { session: "s", branch: "feature/t236-x", agent: "agy" }, eng2: { session: "t", branch: "feature/t1-y" } });
    blocked("eng2", "the PC is down");
    board([{ who: "eng2", now: "T1: y", park: "waiting" }]);
    expect(guard({})).toContain('eng2 is blocked (5m ago): "the PC is down". Answer each with ringmaster reply <member> "<answer>" (it says if anything more is needed).');
    blocked("eng1", "stuck");
    board([{ who: "eng2", now: "T1: y" }, { who: "eng1", now: "T236: z" }]);
    const both = guard({});
    expect(both).toContain('eng1 is blocked (5m ago): "stuck"');
    expect(both).toContain('eng2 is blocked (5m ago): "the PC is down"');
    expect(both).not.toContain("SendMessage");
  });
});
