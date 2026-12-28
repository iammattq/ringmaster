import fs from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { expect, it } from "vitest";
import { queueAlerts, rings } from "../core/checkin.mjs";
import { releaseItem } from "../core/board/release-item.mjs";
import { opensRelease } from "../board/src/release-lists";
import { outsideReason } from "../core/tiers.mjs";
import { CORE, data, dir, env, read, repo, state, write } from "./helpers/harness";

const now = Date.now();
const ago = (min: number) => now - min * 60_000;
const since = (min: number) => new Date(ago(min)).toISOString();
const list = [{ id: "T10", hold: { reason: "needs code", after: ["T1", "T2", "T3", "T4"] } }];
const idleSince = { eng1: ago(21), eng2: ago(22) };

it("shares the guard's exceptions and rings once per card that could start", () => {
  const outside = ["D-decision", "L-T42", "v1.2.0"].map(reason => ({ hold: { reason } }));
  expect(outside.every(x => outsideReason(x.hold.reason))).toBe(true);
  const input = { now, list: [...list, ...outside], idleSince,
    landing: new Set(["T4"]), prs: { "feature/t1-a": { state: "open" } },
    facts: { inbox: {
      a: [{ kind: "done", branch: "feature/t2-b" }, { kind: "answer", back: true }],
      b: [{ kind: "done", branch: "feature/t3-c", text: "T3 done", at: since(5) }],
    } } };
  expect(queueAlerts({ ...input, list: outside }).lines).toEqual([]);
  expect(queueAlerts({ ...input, idleSince: { ...idleSince, eng1: ago(20) } }).lines).toEqual([]);
  const first = queueAlerts(input);
  expect(rings(first.lines)).toBe(true);
  expect(first.lines[0]).toMatch(/T10.*T1 in review.*T2 sent back.*T3 done.*T4 queued to land$/);
  expect(queueAlerts({ ...input, prs: {} }, first.seen).lines).toEqual([]);
  expect(queueAlerts({ ...input, list: [...list, { id: "T11", hold: { reason: "after T8", after: ["T8"] } }] }, first.seen).lines[0]).toContain("T8 building");
  // T1103: another idle worker, a reworded hold, or a new idle spell brings no card that wasn't told
  expect(queueAlerts({ ...input, idleSince: { ...idleSince, eng3: ago(40) } }, first.seen).lines).toEqual([]);
  expect(queueAlerts({ ...input, list: [{ id: "T10", hold: { reason: "said another way", after: ["T1"] } }, ...outside] }, first.seen).lines).toEqual([]);
  const busy = queueAlerts({ ...input, idleSince: {} }, first.seen);
  expect(queueAlerts({ ...input, idleSince: { eng4: ago(25), eng5: ago(25) } }, busy.seen).lines).toEqual([]);
});

it("rings again for a card freed from its limit, or back in the queue, also when that came about while members worked (T1103)", () => {
  const input = { now, list, idleSince }, limited = { ...input, limit: () => "the harness line is full" }, first = queueAlerts(input);
  expect(first.lines).toHaveLength(1);
  const held = queueAlerts(limited, first.seen);
  expect(held.lines).toEqual([]);
  expect(queueAlerts(input, held.seen).lines).toEqual(first.lines);
  expect(queueAlerts(input, queueAlerts({ ...limited, idleSince: {} }, first.seen).seen).lines).toEqual(first.lines);
  expect(queueAlerts(input, queueAlerts({ ...input, list: [] }, first.seen).seen).lines).toEqual(first.lines);
  // a card that came while members worked was never told: it rings at the next idle spell
  const more = { ...input, list: [...list, { id: "T11", hold: { reason: "after T10" } }] };
  expect(queueAlerts(more, queueAlerts({ ...more, idleSince: {} }, first.seen).seen).lines).toHaveLength(1);
});

it("ignores automatic holds even when their reasons change during an idle spell", () => {
  const auto = [
    { id: "T20", hold: { reason: "harness line", auto: { after: "T8", why: "H" } } },
    { id: "T21", hold: { reason: "capacity", pool: true } },
    { id: "T22", hold: { reason: "overlap", auto: { after: "T9", why: "touches" } } },
  ];
  expect(queueAlerts({ now, idleSince, list: auto }).lines).toEqual([]);
  const input = { now, idleSince, list: [...list, ...auto] };
  const first = queueAlerts(input);
  expect(first.lines).toEqual(queueAlerts({ now, idleSince, list }).lines);
  auto[0].hold.reason = "different blocker";
  expect(queueAlerts(input, first.seen).lines).toEqual([]);
});

it("leaves a deferred bench out of both PC alerts and the line behind other jobs, waiting or running: it steps aside by itself", () => {
  const later = { pid: 5, own: true, kind: "bench", later: "T15", label: "overnight", state: "waiting", since: since(180) };
  expect(queueAlerts({ now, list, jobs: [later] }).lines).toEqual([]);
  const suite = { pid: 6, own: true, label: "tests", branch: "feature/t16-fix", state: "waiting", since: since(190) };
  const lines = queueAlerts({ now, list, jobs: [suite, later] }).lines;
  expect(lines).toEqual(["alarm: tests (T16) waiting for the PC over 15 min. Behind it: nothing"]);
  const running = { ...later, state: "running", since: since(31) };
  expect(queueAlerts({ now, list, jobs: [running] }).lines).toEqual([]);
});

it("rings once for each long PC wait and exclusive run, including the cards behind it", () => {
  const jobs = [
    { pid: 1, label: "bench", own: true, kind: "bench", branch: "feature/t12-bench", state: "running", since: since(30) },
    { pid: 2, label: "suite", own: true, branch: "feature/t13-test", state: "waiting", since: since(15) },
    { pid: 3, label: "shots", own: true, branch: "feature/t14-x", state: "waiting", since: since(5) },
    { pid: 4, label: "build", own: true, kind: "build", state: "running", since: since(40) },
  ];
  expect(queueAlerts({ now, jobs, list }).lines).toEqual([]);
  const input = { now: now + 1, jobs, list };
  const first = queueAlerts(input);
  expect(first.lines).toHaveLength(2);
  expect(first.lines[0]).toMatch(/bench \(T12\).*whole PC.*suite \(T13\).*shots \(T14\)/);
  expect(first.lines[1]).toMatch(/suite \(T13\).*waiting.*shots \(T14\)/);
  expect(queueAlerts({ ...input, jobs: jobs.slice(0, 2) }, first.seen).lines).toEqual([]);
  const retry = queueAlerts({ ...input, jobs: [{ ...jobs[0], state: "waiting", since: since(1) }, jobs[1]] }, first.seen);
  expect(queueAlerts({ ...input, jobs: [{ ...jobs[0], since: since(31) }, jobs[1]] }, retry.seen).lines).toEqual([]);
});

it("only offers the ready cut a queued card waits on, through the existing Release dialog", () => {
  const cut = { version: "v1.2.0", planned: "v1.2.0", status: "ready" };
  const waiting = [{ id: "T529", hold: { reason: "waits for v1.2.0 to be released" } }];
  const item = releaseItem(waiting, cut);
  expect(item?.title).toBe("Release v1.2.0: T529 waits on it");
  expect(opensRelease(item?.id, cut)).toBe(true);
  const input = { now, list: waiting, cut };
  const first = queueAlerts(input);
  expect(first.lines).toEqual(["alarm: " + item?.title]);
  const publicWait = [{ id: "T529", hold: { reason: "waits for v1.2.0 to go public" } }];
  expect(releaseItem(publicWait, cut)).toEqual(item);
  expect(queueAlerts({ ...input, list: publicWait }).lines).toEqual(first.lines);
  expect(queueAlerts(input, first.seen).lines).toEqual([]);
  expect(releaseItem([{ id: "T529", hold: { reason: "Wait for v1.2.0 to GO PUBLIC" } }], cut)).toEqual(item);
  for (const reason of ["broke in v1.2.0", "D-T501 needs the v1.2.0 API", "waits for v1.2.01 to be released"]) {
    const mentions = [{ id: "T529", hold: { reason } }];
    expect(releaseItem(mentions, cut)).toBeNull();
    expect(queueAlerts({ ...input, list: mentions }).lines).toEqual([]);
  }
  expect(releaseItem([], cut)).toBeNull();
  expect(releaseItem(list, cut)).toBeNull();
  for (const change of [{ status: "planned" }, { version: "v1.2.01" }, { go: since(2) }, { mac: { state: "running" } }, { status: "tagged" }]) {
    expect(releaseItem(waiting, { ...cut, ...change })).toBeNull();
  }
  expect(releaseItem(waiting, null)).toBeNull();
});

it("carries watchdog observations through quiet check-ins, and a new idle spell rings only for another card", () => {
  const run = (script: string, ...args: string[]) => execFileSync("node", [CORE + "/" + script + ".mjs", ...args],
    { cwd: repo, env: env({ HEAVY_LOCK_DIR: dir + "/locks" }), encoding: "utf8" });
  const ring = () => run("checkin", "--ring");
  const board = (now = "") => write(data("team-status.json"), { people: [{ who: "eng1", now }, { who: "eng2" }] });
  board();
  write(data("next.json"), list);
  const file = state + "/queue-watch.json";
  write(file, { idleSince });
  run("watchdog");
  expect(read(file).idleSince).toEqual(idleSince);
  expect(ring()).toContain("idle over 20 min");
  expect(ring()).not.toContain("idle over 20 min");
  board("T99");
  run("watchdog");
  expect(read(file).idleSince.eng1).toBeUndefined();
  ring();
  board();
  write(file, { idleSince, at: Date.now() });
  expect(ring()).not.toContain("idle over 20 min");
  write(data("next.json"), [...list, { id: "T11", text: "x", hold: { reason: "after T10" } }]);
  expect(ring()).toContain("idle over 20 min");
});

it("keeps the previous release alert and other checks when a release plan read throws", () => {
  const ring = () => spawnSync("node", [CORE + "/checkin.mjs", "--ring"], { cwd: repo, env: env(), encoding: "utf8" });
  const ready = { version: "v1.2.0", status: "ready", items: ["T1"] };
  const title = "Release v1.2.0: T529 waits on it";
  write(data("team-status.json"), { people: [{ who: "eng1" }, { who: "eng2" }] });
  write(data("next.json"), [...list, { id: "T529", hold: { reason: "waits for v1.2.0 to go public" } }]);
  write(data("releases.json"), [ready]);
  expect(ring().stdout).toContain(title);

  write(state + "/queue-watch.json", { idleSince, at: Date.now() });
  write(data("releases.json"), [{ ...ready, items: null }]);
  const result = ring();
  expect(result.status).toBe(0);
  expect(result.stderr).toContain("release plan unavailable");
  expect(result.stdout).toContain("idle over 20 min");
  expect(result.stdout).not.toContain(title);
  expect(read(state + "/checkin.json").alerts.release).toBe(title);

  write(data("releases.json"), [ready]);
  const recovered = ring();
  expect(recovered.status).toBe(0);
  expect(recovered.stderr).not.toContain("release plan unavailable");
  expect(recovered.stdout).not.toContain(title);
  expect(read(state + "/checkin.json").alerts.release).toBe(title);
});

it("still writes watch.json when the queue observation cannot be saved", () => {
  fs.mkdirSync(state + "/queue-watch.json", { recursive: true });
  write(data("watch.json"), { at: "old" });
  const result = spawnSync("node", [CORE + "/watchdog.mjs"], {
    cwd: repo, env: env({ HEAVY_LOCK_DIR: dir + "/locks" }), encoding: "utf8",
  });
  expect(result.status).toBe(0);
  expect(result.stderr).toContain("queue observations not saved");
  expect(read(data("watch.json")).at).not.toBe("old");
});
