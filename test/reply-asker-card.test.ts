// T451 round 2: a card chat's Ask the PM is filed under the card's id, and `ringmaster reply asker <card> "…"` answers it
// (checkin prints that command); a first word that names no open ask stays part of the answer.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { CORE, data, env, repo, write } from "./helpers/harness";

const reply = (...a: string[]) => spawnSync("node", [CORE + "/reply.mjs", ...a], { env: env(), encoding: "utf8", cwd: repo });
const asks = () => fs.readFileSync(data("asker-asks.jsonl"), "utf8").trim().split("\n").map(l => JSON.parse(l));
const open = (...ids: string[]) => write(data("asker-asks.jsonl"), ids.map(id => JSON.stringify({ at: new Date().toISOString(), kind: "ask", id, thread: id, text: `about ${id}?` })).join("\n") + "\n");

describe("reply asker with a card id (T451 round 2)", () => {
  it("two asks open: the card's id picks the card's ask, the answer without the id", () => {
    open("Q3", "T451");
    const r = reply("asker", "T451", "Yes, still on.");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("(T451)");
    expect(asks().at(-1)).toMatchObject({ kind: "reply", id: "T451", text: "Yes, still on." });
  });
  it("one ask open: named by its card id, the answer doesn't start with the id", () => {
    open("T451");
    expect(reply("asker", "T451", "Yes.").status).toBe(0);
    expect(asks().at(-1)).toMatchObject({ kind: "reply", id: "T451", text: "Yes." });
  });
  it("a first word that names no open ask stays in the answer", () => {
    open("T451");
    expect(reply("asker", "T12", "landed this morning.").status).toBe(0);
    expect(asks().at(-1)).toMatchObject({ kind: "reply", id: "T451", text: "T12 landed this morning." });
  });
  it("Qn still works", () => {
    open("Q3", "T451");
    expect(reply("asker", "Q3", "No.").status).toBe(0);
    expect(asks().at(-1)).toMatchObject({ kind: "reply", id: "Q3", text: "No." });
  });
});
