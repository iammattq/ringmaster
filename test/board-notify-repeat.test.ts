// T187: anything blocked is announced again every hour until it clears; a Silence (1 hour, 4 hours, until 08:00
// tomorrow) skips the repeats until it ends; the clock and the silences live in the project's state folder
// (repeat.json), so a board restart neither repeats early nor forgets. The clock is driven by hand here.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "notify-repeat-"));
process.env.RINGMASTER_STATE_ROOT = dir + "/state";
process.env.RINGMASTER_CONFIG = dir + "/machine.json";
process.env.RINGMASTER_HARNESS = dir + "/h";
process.env.RINGMASTER_PROJECT = dir + "/none";
const { REPEAT_MS, blockedItems, checkRepeats, readRepeat, repeats, silence, silenceUntil } = await import("../core/board/notify.mjs");
const { notifyArgs, desktopSender } = await import("../core/board/desktop.mjs");
const { payload } = await import("../core/board/push.mjs");
const { projectPaths } = await import("../core/paths.mjs");

const H = REPEAT_MS, T0 = Date.parse("2026-11-25T12:00:00Z");
const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v, null, 2)); };
let n = 0, repo: string, name: string;
const data = (rel: string) => path.join(repo, ".ringmaster", rel);
const list = () => [{ name, root: repo, p: projectPaths(repo) }];
const blocker = (at: string) => put(data("inbox/eng4.jsonl"), JSON.stringify({ at, kind: "blocked", text: "eng4: the push channel can't carry a key" }) + "\n");
/** One poll at `t`: what it announced. */
const poll = (t: number) => { const out: any[] = []; checkRepeats(list(), (x: any) => out.push(x), t); return out; };

beforeEach(() => {
  name = "rp" + ++n;
  repo = `${dir}/${name}`;
  put(repo + "/.ringmaster/config.json", { name });
  put(data("decisions.json"), { decide: [], look: [], run: [] });
  put(data("decisions-answers.json"), {});
  put(data("team-status.json"), { people: [{ who: "PM" }, { who: "eng4", now: "T187: the box" }] });
  // the board has looked at this project before: its repeat clock is started
  put(`${dir}/state/${name}/repeat.json`, { items: {}, silences: {} });
});
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("a blocked member, hour by hour", () => {
  it("blocked at t0: announced at t0, t0+1h, t0+2h, and not between", () => {
    blocker(new Date(T0).toISOString());
    expect(poll(T0)).toMatchObject([{ project: name, kind: "Blocked", id: "eng4", title: "Blocked · eng4", body: "the push channel can't carry a key", key: `blocked:eng4:${new Date(T0).toISOString()}`, repeat: true }]);
    expect(poll(T0 + 3_000)).toEqual([]);
    expect(poll(T0 + H - 1)).toEqual([]);
    expect(poll(T0 + H)).toHaveLength(1);
    expect(poll(T0 + H + 30 * 60_000)).toEqual([]);
    expect(poll(T0 + 2 * H)).toHaveLength(1);
  });
  it("silenced 4 hours at t0+1h: skips t0+2h…t0+4h, announced at t0+5h", () => {
    blocker(new Date(T0).toISOString());
    expect(poll(T0)).toHaveLength(1);
    const [it] = poll(T0 + H);
    expect(silence(name, it.key, silenceUntil("4h", T0 + H), T0 + H)).toBe("");
    for (const h of [2, 3, 4]) expect(poll(T0 + h * H)).toEqual([]);
    expect(poll(T0 + 4 * H + 59 * 60_000)).toEqual([]);
    expect(poll(T0 + 5 * H)).toHaveLength(1);
    // the silence is over and forgotten
    expect(readRepeat(name)!.silences).toEqual({});
  });
  it("cleared: never announced again", () => {
    blocker(new Date(T0).toISOString());
    expect(poll(T0)).toHaveLength(1);
    put(data("inbox/eng4.jsonl"), JSON.stringify({ at: new Date(T0 + 60_000).toISOString(), kind: "answer", text: "use the tag" }) + "\n");
    for (const h of [1, 2, 3, 10]) expect(poll(T0 + h * H)).toEqual([]);
    expect(readRepeat(name)!.items).toEqual({});
  });
  it("a board restart (a fresh read of repeat.json) neither repeats early nor forgets a silence", async () => {
    blocker(new Date(T0).toISOString());
    expect(poll(T0)).toHaveLength(1);
    // a new module instance stands for the restarted server
    const again = await import("../core/board/notify.mjs?restart" as string);
    const out: any[] = [];
    again.checkRepeats(list(), (x: any) => out.push(x), T0 + 10 * 60_000);
    expect(out).toEqual([]);
    const [it] = poll(T0 + H);
    silence(name, it.key, T0 + 3 * H, T0 + H);
    again.checkRepeats(list(), (x: any) => out.push(x), T0 + 2 * H);
    expect(out).toEqual([]);
  });
  it("the first look at a project (no repeat.json) announces none and starts the hour", () => {
    fs.rmSync(`${dir}/state/${name}/repeat.json`);
    blocker(new Date(T0).toISOString());
    expect(poll(T0)).toEqual([]);
    expect(poll(T0 + H)).toHaveLength(1);
  });
});

describe("what's blocked", () => {
  it("a blocker, a question once it's the designer's, a park on another project; not a fresh question, a job or a plain park", () => {
    put(data("team-status.json"), { people: [{ who: "PM" }, { who: "eng1", now: "T1: a" }, { who: "eng2", now: "T2: b" }, { who: "eng3", now: "T3: c", park: "needs the Drawer", parkOn: "levain" }, { who: "eng4", now: "T4: d", park: "held" }, { who: "eng5", now: "T5: e" }] });
    put(data("inbox/eng1.jsonl"), JSON.stringify({ at: new Date(T0 - 20 * 60_000).toISOString(), kind: "question", text: "which port?" }) + "\n");
    put(data("inbox/eng2.jsonl"), JSON.stringify({ at: new Date(T0 - 5 * 60_000).toISOString(), kind: "question", text: "which tag?" }) + "\n");
    put(data("watch.json"), { people: { eng5: { state: "active", busy: true, job: "tests running on the PC" } }, runs: [] });
    expect(blockedItems(projectPaths(repo), { now: T0 }).map((i: any) => [i.kind, i.id, i.wait])).toEqual([["Question", "eng1", 0], ["Waiting on levain", "eng3", 0]]);
  });
  it("an alarm repeats an hour after it first showed (its first alert is the new-item one); a Decide, Look, Run or look+decide pair never repeats (T222)", () => {
    put(data("decisions.json"), { decide: [{ id: "D1", title: "Sky" }, { id: "D2", title: "Pair" }], look: [{ id: "L2", what: "x", for: "D2" }, { id: "L3", what: "y" }], run: [{ id: "R1", title: "Log in", what: "w", commands: [] }] });
    put(data("watch.json"), { runs: [{ id: "W-eng1", title: "eng1 silent", what: "", commands: [] }] });
    const items = [{ key: "Decide:D1", kind: "Decide", id: "D1", title: "Sky" }, { key: "Decide:D2", kind: "Decide", id: "D2", title: "Pair" }, { key: "Look:L2", kind: "Look", id: "L2", title: "x", for: "D2" }, { key: "Look:L3", kind: "Look", id: "L3", title: "y" }, { key: "Run:R1", kind: "Run", id: "R1", title: "Log in" }, { key: "Alarm:W-eng1", kind: "Alarm", id: "W-eng1", title: "eng1 silent" }, { key: "Answer:Q3", kind: "Answer", id: "Q3", title: "a" }, { key: "Warning:C1", kind: "Warning", id: "C1", title: "w" }];
    const b = blockedItems(projectPaths(repo), { items, now: T0 });
    expect(b.map((i: any) => i.key)).toEqual(["Alarm:W-eng1"]);
    expect(b.every((i: any) => i.wait === H)).toBe(true);
    // first seen at t0: nothing then, the first repeat at t0+1h, then hourly
    let state = { items: {}, silences: {} } as any;
    const at = (t: number) => { const r = repeats(b, state, t); state = r.state; return r.due.map((i: any) => i.key); };
    expect(at(T0)).toEqual([]);
    expect(at(T0 + H - 1)).toEqual([]);
    expect(at(T0 + H)).toEqual(["Alarm:W-eng1"]);
    expect(at(T0 + 2 * H - 1)).toEqual([]);
    expect(at(T0 + 2 * H)).toEqual(["Alarm:W-eng1"]);
  });
  it("hour by hour: a decide, look and run waiting all day are never announced again; the alarm beside them is, hourly (T222)", () => {
    put(data("decisions.json"), { decide: [{ id: "D1", title: "Sky" }], look: [{ id: "L3", what: "y" }], run: [{ id: "R1", title: "Log in", what: "w", commands: [] }] });
    put(data("watch.json"), { runs: [{ id: "W-eng1", title: "eng1 silent", what: "", commands: [] }] });
    expect(poll(T0)).toEqual([]);
    for (const h of [1, 2, 5, 24]) expect(poll(T0 + h * H).map((x: any) => x.key)).toEqual(["Alarm:W-eng1"]);
  });
  it("a silence stored on a decision (before T222) is harmless: the decide still never repeats, the silence ends as usual", () => {
    put(data("decisions.json"), { decide: [{ id: "D1", title: "Sky" }], look: [], run: [] });
    put(`${dir}/state/${name}/repeat.json`, { items: { "Decide:D1": { since: T0 - 3 * H, last: T0 - 2 * H } }, silences: { "Decide:D1": T0 + H } });
    expect(poll(T0)).toEqual([]);
    expect(readRepeat(name)!.items).toEqual({});
    expect(poll(T0 + 2 * H)).toEqual([]);
    expect(readRepeat(name)!.silences).toEqual({});
  });
});

describe("silences", () => {
  it("1 hour, 4 hours, until 08:00 local next", () => {
    const t = new Date(2026, 10, 25, 15, 30).getTime();
    expect(silenceUntil("1h", t)).toBe(t + H);
    expect(silenceUntil("4h", t)).toBe(t + 4 * H);
    expect(silenceUntil("tomorrow", t)).toBe(new Date(2026, 10, 26, 8, 0).getTime());
    // before 08:00, "tomorrow" is this morning's 08:00
    expect(silenceUntil("tomorrow", new Date(2026, 10, 26, 2, 0).getTime())).toBe(new Date(2026, 10, 26, 8, 0).getTime());
    expect(silenceUntil("forever", t)).toBeNull();
  });
  it("saves one (another's kept), lifts one with a time already past, refuses a bad key or past a week", () => {
    expect(silence(name, "a", T0 + H, T0)).toBe("");
    expect(silence(name, "b", T0 + 2 * H, T0)).toBe("");
    expect(readRepeat(name)!.silences).toEqual({ a: T0 + H, b: T0 + 2 * H });
    expect(silence(name, "a", 0, T0)).toBe("");
    expect(readRepeat(name)!.silences).toEqual({ b: T0 + 2 * H });
    expect(silence(name, "", T0 + H, T0)).toMatch(/no such alert/);
    expect(silence(name, "c", T0 + 8 * 24 * H, T0)).toMatch(/within a week/);
  });
});

describe("the alerts' Silence actions", () => {
  const n = { project: "p", id: "eng4", key: "blocked:eng4:t", title: "Blocked · eng4", body: "b", path: "/?project=p&open=eng4" };
  it("the phone's push carries the key, renotify and the three actions; a new-item alert none", () => {
    expect(payload(n)).toEqual({ title: "Blocked · eng4", body: "b", url: "/?project=p&open=eng4", tag: "p:eng4", project: "p", key: "blocked:eng4:t", renotify: true,
      actions: [{ action: "silence-1h", title: "Silence 1 hour" }, { action: "silence-4h", title: "Silence 4 hours" }, { action: "silence-tomorrow", title: "Silence until tomorrow" }] });
    expect(payload({ ...n, key: undefined })).toEqual({ title: "Blocked · eng4", body: "b", url: "/?project=p&open=eng4", tag: "p:eng4" });
  });
  it("the laptop's notify-send offers them beside Open, and the one clicked silences", async () => {
    expect(notifyArgs(n, { icon: "i" })).toEqual(["--app-name=Ringmaster", "--icon=i", "--action=default=Open the board", "--action=silence-1h=Silence 1 hour", "--action=silence-4h=Silence 4 hours", "--action=silence-tomorrow=Silence until tomorrow", "--", "Blocked · eng4", "b"]);
    expect(notifyArgs(n, { icon: "i", actions: false })).toEqual(["--app-name=Ringmaster", "--icon=i", "--", "Blocked · eng4", "b"]);
    const script = `${dir}/notify-send`;
    put(script, '#!/bin/sh\n[ "$1" = --help ] && { echo "--action"; exit 0; }\necho silence-4h\n');
    fs.chmodSync(script, 0o755);
    const got: any[] = [];
    const send = desktopSender({ cmd: script, open: () => got.push("open"), silence: (x: any, c: string) => got.push([x.key, c]) })!;
    send(n);
    await expect.poll(() => got).toEqual([["blocked:eng4:t", "4h"]]);
  });
});

describe("the board server", () => {
  it("POST /api/silence saves the silence, the state shows it; a repeat is sent with its key", async () => {
    put(dir + "/machine.json", { projects: [repo] });
    blocker(new Date().toISOString());
    const { start } = await import("../core/board/server.mjs");
    const got: any[] = [];
    const s = await start({ port: 0, dist: dir + "/dist", notifyMs: 30, senders: [(x: any) => got.push(x)] });
    try {
      await expect.poll(() => got.length, { timeout: 3000 }).toBe(1);
      expect(got[0]).toMatchObject({ kind: "Blocked", id: "eng4", path: `/?project=${name}&open=eng4` });
      const post = (body: unknown, headers: Record<string, string> = { "content-type": "application/json" }) => fetch(`http://localhost:${s.port}/api/silence`, { method: "POST", headers, body: JSON.stringify(body) });
      const r = await post({ project: name, key: got[0].key, for: "1h" });
      expect(r.status).toBe(200);
      const until = (await r.json()).until;
      expect(Date.parse(until) - Date.now()).toBeGreaterThan(H - 60_000);
      const state = await (await fetch(`http://localhost:${s.port}/api/state?project=${name}`)).json();
      expect(state.silences).toEqual({ [got[0].key]: until });
      expect(state.waiting.eng4).toMatchObject({ kind: "blocked", key: got[0].key });
      expect((await post({ project: name, key: got[0].key, for: "forever" })).status).toBe(400);
      expect((await post({ project: name, key: got[0].key, for: "1h" }, { "content-type": "text/plain" })).status).toBe(403);
      expect((await post({ project: name, key: got[0].key, for: "off" })).status).toBe(200);
      expect(readRepeat(name)!.silences).toEqual({});
    } finally { await s.close(); }
  });
});
