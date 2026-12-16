import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, it, vi } from "vitest";
import { poolWhy } from "../core/board/pool-why.mjs";
import { openItems } from "../core/queue-lib.mjs";
import { poolLine } from "../board/src/ly1/shape/poolLine";

const held = (reason: string, fields = {}) => ({ id: "T1", hold: { reason, ...fields } });

it("counts designer-held cards once and shows the first four distinct IDs", () => {
  const cards = ["D-liquid-cp1", "Q849", "L-T12", "R-cut-v1.2.3", "D-T498colours", "Q849"].map(r => held(r));
  expect(poolWhy(cards, ["D-liquid-cp1", "L-T12", "R-cut-v1.2.3", "D-T498colours"].map(id => ({ id })), { questions: [{ id: "Q849" }] })).toBe("6 cards wait on you (D-liquid-cp1, Q849, L-T12, R-cut-v1.2.3 +1)");
});

it("uses only unanswered items about this card for an unnamed wait", () => {
  const queue = { decide: [{ id: "D1", q: "T1 first?" }, { id: "D2", title: "T10" }],
    look: [{ id: "L-T1" }], run: [{ id: "run-now", what: "Release T1" }] };
  expect(poolWhy([held("needs a choice")], openItems(queue, { D1: "yes" }))).toBe("1 card waits on you (L-T1, run-now)");
});

it("groups linked, automatic and known card mentions together", () => {
  expect(poolWhy([held("first", { after: ["T517"] }), held("after T517"),
    held("same file", { auto: { after: "T517", why: "touches" } })], [], { taken: [{ id: "T517" }] }))
    .toBe("3 cards wait on T517");
});

it("keeps different release counts separate", () => {
  expect(poolWhy([held("ship v1.2"), held("after v1.2.1")])).toBe("1 card waits on v1.2, 1 on v1.2.1");
});

it("lists mixed waits in order and separates the harness line from card links", () => {
  const next = [held("line", { auto: { why: "H", after: "T517" } }), held("after v1.2.0"),
    held("after", { after: ["T517"] }), held("D-T517")];
  expect(poolWhy(next, [{ id: "D-T517" }])).toBe("1 card waits on you (D-T517), 1 on T517, 1 on v1.2.0, 1 on the harness line");
});

it("reserves nothing queued for an empty queue and counts capacity and unheld cards", () => {
  expect(poolWhy([])).toBe("nothing queued");
  expect(poolWhy([held("busy", { pool: true }), { id: "T2" }])).toBe("2 queued, ready to start");
  expect(poolWhy([held("v2.1"), { id: "T2" }])).toBe("1 card waits on v2.1, 1 queued, ready to start");
});

it("hides reasons when the pool is full", () => {
  expect(poolLine({ poolSlots: { busy: 1, free: 0 }, poolWhy: "1 card held for another reason" }))
    .toEqual({ count: "1 busy · 0 free", reason: undefined });
});

it("counts answered and withdrawn references as held even with another open item", () => {
  const next = ["D-one", "L-T2", "R-cut-v1.2.0", "Q849", "D-gone"].map(id => held(id));
  expect(poolWhy(next, [{ id: "D-T1" }], { questions: [{ id: "Q849", answer: { text: "ok" } }],
    answers: { "D-one": "yes", "L-T2": "Good", "R-cut-v1.2.0": "go" } })).toBe("5 cards held for other reasons");
});

it("joins multiple blockers, recognizes L12 as a card, and skips completed blockers", () => {
  const next = [held("", { after: ["T517", "T518"] }), held("", { after: ["T517"] }), held("after L12")];
  const taken = [{ id: "L12" }, { id: "T517" }];
  expect(poolWhy(next, [], { taken })).toBe("1 card waits on T517 and T518, 1 on T517, 1 on L12");
  expect(poolWhy(next, [], { taken, inbox: { eng1: [{ kind: "done", text: "T517 done" }] },
    stages: { L12: { stage: "merged" } } })).toBe("1 card waits on T518, 2 cards held for other reasons");
});

it("readState uses the selected project’s worker statuses, holds, questions and answers", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pool-why-"));
  const dir = path.join(root, ".ringmaster");
  const put = (name: string, data: unknown) => fs.writeFileSync(path.join(dir, name), JSON.stringify(data));
  const at = new Date().toISOString();
  try {
    fs.mkdirSync(path.join(dir, "inbox"), { recursive: true });
    put("config.json", { name: path.basename(root), pool: 3 });
    put("team-status.json", { people: [{ who: "eng1", park: "waiting" }, { who: "eng2", now: "T8: Pick a size" }, { who: "eng9", now: "T9" }] });
    put("inbox/eng2.jsonl", { kind: "question", text: "Which one?", at });
    put("decisions.json", { decide: [{ id: "D-test", q: "Go?" }] });
    put("decisions-answers.json", { "D-test": "yes" });
    put("questions.json", [{ id: "Q7", text: "Ready?", at }]);
    put("next.json", ["D-test", "Q7"].map((reason, i) => ({ id: "T" + (i + 1), text: reason, at, hold: { reason, at } })));
    const { readState } = await import("../core/board/state.mjs");
    const state = readState(root, { readOnly: true });
    expect(state.poolSlots).toMatchObject({ busy: 2, free: 1, rows: [{ status: "waiting" }, { status: "blocked" }, { status: "free" }] });
    expect(poolLine(state)).toEqual({ count: "2 busy · 1 free", reason: "1 card waits on you (Q7), 1 card held for another reason" });
    put("question-answers.json", { Q7: { text: "Ready", at } });
    expect(readState(root, { readOnly: true }).poolWhy).toBe("2 cards held for other reasons");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// Only replace the pool child during these tests. The readState test above
// exercises the real process, as do all unrelated calls to git and node.
const child = vi.hoisted(() => vi.fn());
vi.mock("node:child_process", async (orig) => {
  const real = await orig<typeof import("node:child_process")>();
  return { ...real, execFileSync(cmd: string, args: string[], options: any) {
    if (child.getMockImplementation() && cmd === process.execPath && args[0]?.endsWith("/pool-slots.mjs")) {
      return child(options.timeout);
    }
    return real.execFileSync(cmd, args, options);
  } };
});

it("keeps the board readable when the pool child fails, then retries after the cache expires", async () => {
  const { readState } = await import("../core/board/state.mjs");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pool-failure-"));
  const now = vi.spyOn(Date, "now").mockReturnValue(Date.now());
  try {
    fs.mkdirSync(path.join(root, ".ringmaster"));
    fs.writeFileSync(path.join(root, ".ringmaster/config.json"), JSON.stringify({ pool: 3 }));
    child.mockImplementation(() => { throw new Error("timeout"); });
    const read = () => readState(root, { readOnly: true });
    const state = read();
    expect(state.pool).toBe(3);
    expect(state.poolSlots).toBeNull();
    expect(state.poolWhy).toBeUndefined();
    expect(poolLine(state)).toBeNull();
    expect(read().poolSlots).toBeNull();
    expect(child).toHaveBeenCalledTimes(1);
    expect(child).toHaveBeenCalledWith(2000);
    now.mockReturnValue(Date.now() + 4000);
    child.mockReturnValue("bad JSON");
    expect(read().poolSlots).toBeNull();
    expect(child).toHaveBeenCalledTimes(2);
    now.mockReturnValue(Date.now() + 4000);
    child.mockReturnValue('{"eng1":"unknown"}');
    expect(read().poolSlots).toBeNull();
    now.mockReturnValue(Date.now() + 4000);
    child.mockReturnValue('{"eng1":true}');
    expect(read().poolSlots).toMatchObject({ busy: 1, free: 2, rows: [{ status: "working" }, { status: "free" }, { status: "free" }] });
  } finally {
    now.mockRestore();
    child.mockReset();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

it("shares counts across reads only for the same project and size", async () => {
  const { poolSlots } = await import("../core/board/pool-slots.mjs");
  const a = { project: "/pool-test-a", name: "a", board: "a.json" };
  const b = { project: "/pool-test-b", name: "b", board: "b.json" };
  try {
    child.mockReturnValue('{"eng1":true}');
    const first = poolSlots(a, 3, {});
    expect(first).toMatchObject({ busy: 1, free: 2 });
    child.mockReturnValue('{"eng1":false}');
    expect(poolSlots(b, 3, {})).toMatchObject({ busy: 0, free: 3 });
    expect(poolSlots(a, 3, {})).toBe(first);
    child.mockReturnValue('{"eng4":true}');
    expect(poolSlots(a, 4, {})).toMatchObject({ busy: 1, free: 3 });
    expect(child).toHaveBeenCalledTimes(3);
  } finally {
    child.mockReset();
  }
});
