import fs from "node:fs";
import os from "node:os";
import { afterAll, expect, it } from "vitest";

const dir = fs.mkdtempSync(os.tmpdir() + "/t790-");
process.env.RINGMASTER_STATE_ROOT = dir + "/state";
process.env.RINGMASTER_CONFIG = dir + "/machine.json";
process.env.RINGMASTER_HARNESS = dir + "/h";
process.env.RINGMASTER_PROJECT = dir + "/none";
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

it("reads only the selected project's Flow facts through the read-only board", async () => {
  const root = dir + "/gamma", data = root + "/.ringmaster", state = dir + "/state/gamma";
  fs.mkdirSync(data + "/metrics", { recursive: true });
  fs.mkdirSync(state, { recursive: true });
  fs.writeFileSync(data + "/config.json", '{"name":"gamma"}');
  const other = dir + "/delta";
  fs.mkdirSync(other + "/.ringmaster/metrics", { recursive: true });
  fs.writeFileSync(other + "/.ringmaster/config.json", '{"name":"delta"}');
  fs.writeFileSync(data + "/taken.json", JSON.stringify([{ id:"T1", was:"T9" }]));
  fs.writeFileSync(dir + "/machine.json", JSON.stringify({ projects: [root, other] }));
  const at = "2026-12-21T17:00:00Z", queuedAt = "2026-12-21T16:00:00Z";
  fs.writeFileSync(other + "/.ringmaster/metrics/events.jsonl", JSON.stringify({ code:"T1", kind:"back", at, why:"designer" }));
  const events = [
    { kind: "queue-state", state: "free", code:"T9", at: queuedAt }, { kind: "started" },
    { kind: "back", code:"T9", why: "conflict" }, { kind: "back", why: "conflict", notice: "rebase" },
    { kind: "back", code: "T2" }, { kind: "incident" },
  ].map(e => JSON.stringify({ code: "T1", at, text: "private", ...e })).join("\n");
  fs.writeFileSync(data + "/metrics/events.jsonl", events + "\n{");
  const runs = [{ step: "whole suite", secs: 42, verdict: "green" }];
  fs.writeFileSync(state + "/landing-rounds.jsonl", JSON.stringify({
    kind: "round", at, started: queuedAt, roundAt: at, outcome: "landed", why: "private",
    cards: [{ code: "T9, T2", queuedAt }], culprits: ["T3"], runs,
  }));
  fs.writeFileSync(state + "/held-merges.json", JSON.stringify([{ codes: ["T4"], at }]));
  const { start } = await import("../core/board/server.mjs");
  const s = await start({ port: 0, dist: dir + "/dist", senders: [], readOnly: true });
  try {
    const url = 'http://localhost:' + s.port + '/api/flow?project=gamma';
    const feed = await (await fetch(url)).json();
    expect(JSON.stringify(feed)).not.toContain("private");
    expect(feed.cards.T1.backs).toEqual([{ at, why: "conflict", notice: null }, { at, why: "conflict", notice: "rebase" }]);
    expect(feed.cards.T1.queue).toEqual([{ at: queuedAt, state: "free" }, { at, state: "taken" }]);
    expect(feed.cards.T2.rounds).toEqual([{ at, started: queuedAt, roundAt: at, queuedAt, outcome: "landed", runs, culprit: false }]);
    expect(feed.cards.T3.rounds[0].culprit).toBe(true);
    expect(feed.cards.T4.queuedAt).toBe(at);
    const filtered = await (await fetch(url + "&id=T1")).json();
    expect(filtered.cards).toEqual({ T1:feed.cards.T1 });
    expect(filtered.cards.T1.rounds).toEqual(feed.cards.T2.rounds);
    expect(feed.cards.T9).toBeUndefined();
    const delta = await (await fetch(url.replace("gamma", "delta"))).json();
    expect(delta.cards).toEqual({ T1:{ queue:[], rounds:[], backs:[{ at, why:"designer", notice:null }] } });
    expect(delta.last).toBeNull();
    expect((await fetch(url.replace("gamma", "unknown"))).status).toBe(404);
  } finally { await s.close(); }
});
