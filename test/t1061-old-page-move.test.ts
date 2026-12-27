// T1061: dragging a card to a new place went, and its `move` with it. A page left open since before is refused, and changes nothing; a
// `queue` that still names a place goes to the end; a `move` rung long ago still reads.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { beforeEach, expect, it } from "vitest";
// @ts-expect-error plain module
import { formatBellLine } from "../core/pm-interactive.mjs";
import { CORE, data, dir, env, read, repo, write } from "./helpers/harness";

const at = "2026-12-20T10:00:00.000Z";
const press = (a: Record<string, unknown>) => {
  const r = spawnSync("node", ["--input-type=module", "-e", `import { apply } from "${CORE}/board/actions.mjs"; process.stdout.write(apply(${JSON.stringify(repo)}, ${JSON.stringify(a)}, { designer: true }));`], { env: env(), encoding: "utf8" });
  expect(r.status, r.stderr).toBe(0);
  return r.stdout;
};
/** Every file of the project's data, by name. */
const files = () => Object.fromEntries(fs.readdirSync(data(""), { withFileTypes: true }).filter(f => f.isFile()).map(f => [f.name, fs.readFileSync(data(f.name), "utf8")]));

beforeEach(() => {
  write(data("todo.json"), [{ id: "T3", text: "three", at }, { id: "T4", text: "four", at }]);
  write(data("next.json"), [{ id: "T1", text: "one", at }, { id: "T2", text: "two", at }]);
  write(data("board-ids.json"), { last: { T: 4, Q: 0, F: 0 }, queued: {}, done: {} });
  write(`${dir}/machine.json`, { projects: [repo] });
  write(data("bell.jsonl"), "");
});

it("an old page's move is refused, in Queued and in To do: no file changes and nothing rings", () => {
  // The first read numbers the queued cards, whatever was pressed.
  press({ kind: "nothing" });
  const was = files();
  for (const a of [{ kind: "move", id: "T2", before: "T1" }, { kind: "move", id: "T1", before: null }, { kind: "move", id: "T3", before: "T4" }])
    expect(press(a)).toBe("unknown action move");
  expect(files()).toEqual(was);
});

it("an old page's queue names a place: the card goes to the end all the same", () => {
  expect(press({ kind: "queue", id: "T3", before: "T1" })).toBe("");
  expect((read(data("next.json")) as { id: string }[]).map(t => t.id)).toEqual(["T1", "T2", "T3"]);
});

it("a move rung before this still reads, whole or not", () => {
  expect(formatBellLine({ kind: "move", id: "T2", text: "two", other: "one", how: "up", whose: "PM" })).toBe("Board event (move): T2 two");
  expect(formatBellLine({ kind: "move" })).toBe("Board event (move):");
});
