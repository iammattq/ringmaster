// Notifications (T59): a new Your work item is announced once, through every channel; a repeat, an update or a board
// restart announces nothing. The laptop's channel is notify-send (a fake script here); the board server polls every
// project it serves and hands each new item to its senders with a link that opens the board at the item.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "notify-test-"));
process.env.RINGMASTER_STATE_ROOT = dir + "/state";
process.env.RINGMASTER_CONFIG = dir + "/machine.json";
process.env.RINGMASTER_HARNESS = dir + "/h";
process.env.RINGMASTER_PROJECT = dir + "/none";
const { workItems, blockedItems, check, fresh } = await import("../core/board/notify.mjs");
const { desktopOn, desktopSender, notifyArgs, desktopLine } = await import("../core/board/desktop.mjs");
const { projectPaths } = await import("../core/paths.mjs");
const { pushChannel, pushDir, subjectFor, subscribe, subscriptions, unsubscribe } = await import("../core/board/push.mjs");

const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 2)); };
let n = 0, repo: string, name: string;
const data = (rel: string) => path.join(repo, ".ringmaster", rel);
const list = () => [{ name, root: repo, p: projectPaths(repo) }];
const sent = () => { const out: any[] = []; return { out, send: (x: any) => out.push(x) }; };

beforeEach(() => {
  name = "proj" + ++n;
  repo = `${dir}/${name}`;
  put(repo + "/.ringmaster/config.json", { name });
  put(data("decisions.json"), { decide: [{ id: "D1", title: "Sky", q: "Blue?" }], look: [], run: [{ id: "R1", title: "Log in", what: "w", commands: ["x"] }] });
  put(data("decisions-answers.json"), {});
});
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("Your work's items", () => {
  it("are the unanswered decides, looks and runs, the alarms not dismissed, the PM logged out and the answers; never a context warning left behind (T1092)", () => {
    put(data("decisions.json"), { decide: [{ id: "D1", title: "Sky", q: "Blue?" }, { id: "D2", q: "Red?" }], look: [{ id: "L1", what: "fails the look gate: hidden on the board" }], run: [{ id: "R1", what: "Log in", commands: [] }] });
    put(data("decisions-answers.json"), { D2: "No" });
    put(data("watch.json"), { runs: [{ id: "W-eng1", title: "eng1 silent", what: "", commands: [] }, { id: "W-eng2", title: "gone", commands: [] }] });
    put(data("watch-dismissed.json"), [{ id: "W-eng2", title: "gone" }]);
    put(`${dir}/state/${name}/context-warning.json`, { session: "s", run: { id: "W-pm-context", title: "PM context over 250k", auto: "pm-guard" } });
    put(`${dir}/state/${name}/pm-login.json`, { run: { id: "W-pm-login", title: "PM logged out", auto: "doorbell" } });
    put(data("questions.json"), [{ id: "Q3", at: "t", text: "Why?" }, { id: "Q4", at: "t", text: "When?" }, { id: "Q5", at: "t", text: "Done one", done: "t" },
      // put away (T69): archived, back from the archive, dismissed
      { id: "Q6", at: "t", text: "a", archived: "t" }, { id: "Q7", at: "t", text: "u", unarchived: "t" }, { id: "Q8", at: "t", text: "d", dismissed: "t" }]);
    put(data("question-answers.json"), { Q3: { at: "t", text: "Because" }, Q5: { at: "t", text: "x" }, Q6: { at: "t", text: "x" }, Q7: { at: "t", text: "x" }, Q8: { at: "t", text: "x" } });
    const p = { ...projectPaths(repo), questions: data("questions.json"), questionAnswers: data("question-answers.json") };
    expect(workItems(p).map((i: any) => [i.kind, i.id, i.title])).toEqual([
      ["Decide", "D1", "Sky"], ["Run", "R1", "Log in"], ["Alarm", "W-eng1", "eng1 silent"], ["Alarm", "W-pm-login", "PM logged out"], ["Answer", "Q3", "Because"],
    ]);
  });
});

describe("the PM's own alarms (T1096)", () => {
  it("are no item, no repeat and no alarm on the board's page", async () => {
    // @ts-ignore
    const { alerts, readState } = await import("../core/board/state.mjs");
    put(data("watch.json"), { runs: [{ id: "PC-down", title: "PC unreachable", commands: [] }], pm: ["W-laptop-load", "W-tmp", "W-blind", "W-slot-4", "W-eng1"].map(id => ({ id, title: id, commands: [] })) });
    const p = projectPaths(repo), alarms = workItems(p).filter((i: any) => i.kind === "Alarm").map((i: any) => i.id);
    expect(alarms).toEqual(["PC-down"]);
    expect(blockedItems(p).map((i: any) => i.id)).toEqual(["PC-down"]);
    expect(readState(repo, { readOnly: true }).watch.runs.map((r: any) => r.id)).toEqual(["PC-down"]);
    expect(alerts(repo, { stack: false }).blocked).toBe(1);
  });
});

describe("Your work's answers in a thread (T105)", () => {
  it("a response's answer stands for its thread, as in For you (T1048); a Make an idea or Make a task (T251) reply never is, nor a Summarize turn's concept draft (T508)", () => {
    put(data("decisions.json"), { decide: [], look: [], run: [] });
    put(data("watch.json"), { runs: [] });
    put(data("questions.json"), [{ id: "Q3", at: "t", text: "Why?" }, { id: "Q4", at: "t", text: "And?", followUp: "Q3" }, { id: "Q5", at: "t", text: "Make an idea from Q3", makeIdea: "Q3" }, { id: "Q8", at: "t", text: "Make a task from Q3", makeTask: "Q3" }, { id: "Q9", at: "t", text: "Summarize Q3 to a doc", makeConcept: "Q3" },
      { id: "Q6", at: "t", text: "Put away", archived: "t" }, { id: "Q7", at: "t", text: "Its response", followUp: "Q6" }]);
    put(data("question-answers.json"), { Q3: { at: "t", text: "Because" }, Q4: { at: "t", text: "More" }, Q5: { at: "t", text: "An idea" }, Q6: { at: "t", text: "x" }, Q7: { at: "t", text: "y" }, Q8: { at: "t", text: "A task" }, Q9: { at: "t", text: "---\ntype: tool\n---\n\n# A concept" } });
    const p = { ...projectPaths(repo), questions: data("questions.json"), questionAnswers: data("question-answers.json") };
    expect(workItems(p).map((i: any) => i.id)).toEqual(["Q4"]);
  });
});

describe("announcing", () => {
  it("the first look at a project announces nothing: what's there was there before", () => {
    const s = sent();
    check(list(), s.send);
    expect(s.out).toEqual([]);
    expect(JSON.parse(fs.readFileSync(`${dir}/state/${name}/notified.json`, "utf8"))).toEqual(["Decide:D1", "Run:R1"]);
  });

  it("a new item is announced once, with its kind, id and title; a repeat or an update announces nothing", () => {
    const s = sent();
    check(list(), s.send);
    put(data("decisions.json"), { decide: [{ id: "D1", title: "Sky", q: "Blue?" }, { id: "D341", title: "How notifications reach you", q: "?" }], look: [], run: [{ id: "R1", title: "Log in", what: "w", commands: ["x"] }] });
    check(list(), s.send);
    expect(s.out).toEqual([{ project: name, kind: "Decide", id: "D341", title: "Decide · D341", body: "How notifications reach you" }]);
    check(list(), s.send);
    put(data("decisions.json"), { decide: [{ id: "D1", title: "Sky, again", q: "Blue?" }, { id: "D341", title: "Reworded", q: "?" }], look: [], run: [] });
    check(list(), s.send);
    expect(s.out).toHaveLength(1);
  });

  it("a board restart announces nothing for the items already there; an id that leaves and comes back stays quiet", () => {
    const s = sent();
    check(list(), s.send);
    put(data("watch.json"), { runs: [{ id: "W-eng3", title: "eng3 silent", commands: [] }] });
    check(list(), s.send);
    expect(s.out.map(x => x.title)).toEqual(["Alarm · W-eng3"]);
    // a restart: a fresh look, the same state folder
    check(list(), s.send);
    put(data("watch.json"), { runs: [] });
    check(list(), s.send);
    put(data("watch.json"), { runs: [{ id: "W-eng3", title: "eng3 silent", commands: [] }] });
    check(list(), s.send);
    expect(s.out).toHaveLength(1);
  });

  it("names the project when the board serves several", () => {
    const first = list()[0];
    name = "proj" + ++n; repo = `${dir}/${name}`;
    put(repo + "/.ringmaster/config.json", { name });
    put(data("decisions.json"), { decide: [], look: [], run: [] });
    const both = [first, list()[0]], s = sent();
    check(both, s.send);
    put(data("decisions.json"), { decide: [{ id: "D9", title: "Nine" }], look: [], run: [] });
    check(both, s.send);
    expect(s.out.map(x => x.title)).toEqual([`${name}: Decide · D9`]);
  });

  describe("a look for a decide (T82)", () => {
    const q = (decide: any[], look: any[]) => put(data("decisions.json"), { decide, look, run: [] });
    const D = (id: string) => ({ id, title: "Decide " + id, q: "?" });
    // a look that passes the gate: a branch at its head, a screenshot newer than that commit and its own, a target
    let head = "";
    const L = (id: string, f?: string) => {
      fs.writeFileSync(path.join(repo, `${id}.png`), id);
      return { id, title: "Look " + id, ...(f ? { for: f } : {}), what: "w", branch: "main", verifiedAt: head, screenshot: `${id}.png`, target: "https://example.com" };
    };
    beforeEach(() => {
      const git = (...a: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { encoding: "utf8" }).trim();
      git("init", "-q", "-b", "main"); git("commit", "-q", "--allow-empty", "-m", "x");
      head = git("rev-parse", "HEAD");
      q([], []);
    });

    it("posted together: one notification, worded for the pair, and nothing later", () => {
      const s = sent();
      check(list(), s.send);
      q([D("D5")], [L("L5", "D5")]);
      check(list(), s.send);
      check(list(), s.send);
      expect(s.out.map(x => [x.kind, x.id, x.title, x.body])).toEqual([["Look + decide", "L5", "Look + decide · L5", "Look L5"]]);
    });
    it("the decide first, the look a poll later: one (the decide's), the look silent", () => {
      const s = sent();
      check(list(), s.send);
      q([D("D5")], []);
      check(list(), s.send);
      q([D("D5")], [L("L5", "D5")]);
      check(list(), s.send);
      expect(s.out.map(x => x.title)).toEqual(["Decide · D5"]);
      expect(JSON.parse(fs.readFileSync(`${dir}/state/${name}/notified.json`, "utf8"))).toEqual(["Decide:D5", "Look:L5"]);
    });
    it("a re-posted look (new id) for a decide already announced sends nothing", () => {
      const s = sent();
      check(list(), s.send);
      q([D("D5")], [L("L5", "D5")]);
      check(list(), s.send);
      q([D("D5")], [L("L6", "D5")]);
      check(list(), s.send);
      expect(s.out).toHaveLength(1);
    });
    it("unpaired decides and looks give one each", () => {
      const s = sent();
      check(list(), s.send);
      q([D("D5"), D("D6")], [L("L5", "D5"), L("L7")]);
      check(list(), s.send);
      expect(s.out.map(x => x.title).sort()).toEqual(["Decide · D6", "Look + decide · L5", "Look · L7"]);
    });
  });

  it("remembers at most KEEP ids, today's always", () => {
    const old = Array.from({ length: 1200 }, (_, i) => "Decide:X" + i);
    const r = fresh([{ key: "Run:R1" }], old);
    expect(r.news).toEqual([{ key: "Run:R1" }]);
    expect(r.seen[0]).toBe("Run:R1");
    expect(r.seen).toHaveLength(1000);
  });
});

describe("the laptop: notify-send", () => {
  const fake = (actions: boolean) => {
    const f = `${dir}/notify-send-${actions ? "a" : "plain"}`;
    fs.writeFileSync(f, `#!/bin/sh\nif [ "$1" = --help ]; then echo "${actions ? "  -A, --action=[NAME=]Text..." : "  -i, --icon=ICON"}"; exit 0; fi\nprintf '%s\\n' "$@" > "${f}.log"\n${actions ? "echo default" : ""}\n`, { mode: 0o755 });
    return f;
  };
  const sample = { title: "Decide · D341", body: "How notifications reach you", url: "http://localhost:4777/?project=p&open=D341" };

  it("shows it as Ringmaster with the board's icon; a click opens the board at the item", async () => {
    const cmd = fake(true), opened: string[] = [];
    desktopSender({ cmd, open: (u: string) => opened.push(u) })!(sample);
    await expect.poll(() => opened, { timeout: 3000 }).toEqual([sample.url]);
    const args = fs.readFileSync(cmd + ".log", "utf8").trim().split("\n");
    expect(args).toEqual(["--app-name=Ringmaster", expect.stringMatching(/--icon=.*board\/public\/icon-192\.png$/), "--action=default=Open the board", "--", "Decide · D341", "How notifications reach you"]);
    expect(fs.existsSync(args[1].slice("--icon=".length))).toBe(true);
  });

  it("without --action, only shows it", async () => {
    const cmd = fake(false), opened: string[] = [];
    desktopSender({ cmd, open: (u: string) => opened.push(u) })!(sample);
    await expect.poll(() => fs.existsSync(cmd + ".log"), { timeout: 3000 }).toBe(true);
    expect(notifyArgs(sample, { actions: false })).not.toContain("--action=default=Open the board");
    expect(fs.readFileSync(cmd + ".log", "utf8")).not.toContain("--action");
    expect(opened).toEqual([]);
  });

  it("is off without notify-send, and doctor says so", () => {
    expect(desktopSender({ cmd: "" })).toBeNull();
    expect(desktopLine("")).toMatch(/off: notify-send isn't installed/);
    expect(desktopLine("/usr/bin/notify-send")).toMatch(/on/);
  });

  it("on a Mac: terminal-notifier opens the board at the item on a click; else osascript only shows it (T272)", async () => {
    const rec = (name: string) => { const f = `${dir}/${name}`; fs.writeFileSync(f, `#!/bin/sh\nprintf '%s\\n' "$@" > "${f}.log"\n`, { mode: 0o755 }); return f; };
    const expectLog = (cmd: string, args: string[]) =>
      expect.poll(() => fs.readFileSync(cmd + ".log", "utf8"), { timeout: 3000 }).toBe(args.join("\n") + "\n");
    const tn = rec("terminal-notifier"), opened: string[] = [];
    desktopSender({ via: { kind: "terminal-notifier", cmd: tn }, open: (u: string) => opened.push(u) })!(sample);
    await expectLog(tn, ["-title", "Ringmaster", "-subtitle", "Decide · D341", "-message", "How notifications reach you", "-open", sample.url]);
    // osascript: the title and body as arguments, never in the script; a real osascript isn't run here
    const osa = rec("osascript");
    desktopSender({ via: { kind: "osascript", cmd: osa } })!({ ...sample, title: `He said "hi" \\ end` });
    await expectLog(osa, [
      "-e", "on run argv", "-e", 'display notification (item 2 of argv) with title "Ringmaster" subtitle (item 1 of argv)', "-e", "end run", "--",
      `He said "hi" \\ end`, "How notifications reach you",
    ]);
    expect(opened).toEqual([]);
    expect(desktopLine("/opt/homebrew/bin/terminal-notifier", "terminal-notifier")).toBe("notify    desktop notifications on (terminal-notifier)");
    expect(desktopLine("osascript", "osascript")).toMatch(/on \(osascript: they only show; brew install terminal-notifier/);
  });

  it("picks the Mac's sender by platform: terminal-notifier when it is on the PATH, else osascript (T272)", async () => {
    const { notifier } = await import("../core/board/desktop.mjs");
    const was = process.env.PATH;
    try {
      process.env.PATH = "/usr/bin:/bin";
      expect(notifier("darwin")).toEqual({ kind: "osascript", cmd: "osascript" });
      fs.mkdirSync(dir + "/tnbin", { recursive: true });
      fs.writeFileSync(dir + "/tnbin/terminal-notifier", "#!/bin/sh\n", { mode: 0o755 });
      process.env.PATH = dir + "/tnbin:/usr/bin:/bin";
      expect(notifier("darwin")).toEqual({ kind: "terminal-notifier", cmd: dir + "/tnbin/terminal-notifier" });
    } finally { process.env.PATH = was; }
  });
});

describe("the board server", () => {
  it("hands each new item to its senders with a link to the item, whether or not a page is open", async () => {
    put(dir + "/machine.json", { projects: [repo] });
    const { start } = await import("../core/board/server.mjs");
    const got: any[] = [];
    const s = await start({ port: 0, dist: dir + "/dist", notifyMs: 30, senders: [(x: any) => got.push(x)] });
    try {
      await new Promise(r => setTimeout(r, 120));
      expect(got).toEqual([]);
      put(data("decisions.json"), { decide: [{ id: "D1", title: "Sky", q: "Blue?" }], look: [], run: [{ id: "R1", title: "Log in", what: "w", commands: ["x"] }, { id: "R2", title: "The row", what: "w", commands: [] }] });
      await expect.poll(() => got.length, { timeout: 3000 }).toBe(1);
      expect(got[0]).toMatchObject({ project: name, kind: "Run", id: "R2", title: "Run · R2", body: "The row", path: `/?project=${name}&open=R2`, url: `http://localhost:${s.port}/?project=${name}&open=R2` });
    } finally { await s.close(); }
  });
});

describe("the laptop's switch (T108)", () => {
  it("is on unless the project's settings.json says desktopNotify false", () => {
    expect(desktopOn(data(""))).toBe(true);
    put(data("settings.json"), { pool: 3 });
    expect(desktopOn(data(""))).toBe(true);
    put(data("settings.json"), { desktopNotify: false });
    expect(desktopOn(data(""))).toBe(false);
    put(data("settings.json"), { desktopNotify: true });
    expect(desktopOn(data(""))).toBe(true);
  });

  it("the board server sends nothing to the desktop while it is off, the phone still gets it; /api/push says which", async () => {
    put(dir + "/machine.json", { projects: [repo] });
    const { start } = await import("../core/board/server.mjs");
    const desk: any[] = [], phone: any[] = [];
    put(data("settings.json"), { desktopNotify: false });
    const s = await start({ port: 0, dist: dir + "/dist", notifyMs: 30, senders: [(x: any) => phone.push(x)], desktopSend: (x: any) => desk.push(x) });
    const runs = (ids: string[]) => put(data("decisions.json"), { decide: [{ id: "D1", title: "Sky", q: "Blue?" }], look: [], run: ids.map(id => ({ id, title: id, what: "w", commands: [] })) });
    try {
      expect(await (await fetch(`http://127.0.0.1:${s.port}/api/push?project=${name}`)).json()).toMatchObject({ desktop: true, desktopOn: false });
      await new Promise(r => setTimeout(r, 120));
      runs(["R1", "R2"]);
      await expect.poll(() => phone.length, { timeout: 3000 }).toBe(1);
      await new Promise(r => setTimeout(r, 120));
      expect(desk).toEqual([]);
      // on again: the next item reaches the desktop as well
      put(data("settings.json"), { desktopNotify: true });
      expect(await (await fetch(`http://127.0.0.1:${s.port}/api/push?project=${name}`)).json()).toMatchObject({ desktopOn: true });
      runs(["R1", "R2", "R3"]);
      await expect.poll(() => desk.map(x => x.id), { timeout: 3000 }).toEqual(["R3"]);
      expect(phone.map(x => x.id)).toEqual(["R2", "R3"]);
    } finally { await s.close(); }
  });
});

describe("the phone: Web Push", () => {
  const sub = (n: number) => ({ endpoint: `https://push.example.net/send/${n}`, keys: { p256dh: "BPk" + n, auth: "au" + n } });
  const fakeLib = (fail: Record<string, number> = {}) => {
    const sent: any[] = []; let made = 0;
    return {
      sent, made: () => made,
      generateVAPIDKeys: () => ({ publicKey: "PUB" + ++made, privateKey: "PRIV" + made }),
      sendNotification: async (s: any, payload: string, o: any) => {
        sent.push({ endpoint: s.endpoint, payload: JSON.parse(payload), o });
        const code = fail[s.endpoint];
        if (code) throw Object.assign(new Error("push failed"), { statusCode: code, body: "" });
      },
    };
  };
  const n1 = { project: "p", id: "D341", title: "Decide · D341", body: "How notifications reach you", path: "/?project=p&open=D341" };

  it("makes the VAPID keys once, into the machine's state, the user's alone", () => {
    const d = `${dir}/push-keys`, lib = fakeLib();
    const a = pushChannel({ dir: d, lib, subject: subjectFor("") });
    const b = pushChannel({ dir: d, lib, subject: subjectFor("") });
    expect(lib.made()).toBe(1);
    expect(a.key).toBe("PUB1");
    expect(b.key).toBe("PUB1");
    expect(fs.statSync(d + "/vapid.json").mode & 0o777).toBe(0o600);
    expect(pushDir()).toBe(`${dir}/state/.push`);
  });

  it("sends each to every subscription; one the push service says is gone (410, 404) is dropped, another failure kept", async () => {
    const d = `${dir}/push-send`;
    for (const i of [1, 2, 3, 4]) expect(subscribe(d, sub(i))).toBe("");
    const lib = fakeLib({ [sub(2).endpoint]: 410, [sub(3).endpoint]: 404, [sub(4).endpoint]: 500 });
    const c = pushChannel({ dir: d, lib, subject: subjectFor("laptop.tail1.ts.net") });
    await c.send(n1);
    expect(lib.sent.map(x => x.endpoint)).toEqual([1, 2, 3, 4].map(i => sub(i).endpoint));
    expect(lib.sent[0].payload).toEqual({ title: "Decide · D341", body: "How notifications reach you", url: "/?project=p&open=D341", tag: "p:D341" });
    expect(lib.sent[0].o.vapidDetails).toEqual({ subject: "https://laptop.tail1.ts.net", publicKey: "PUB1", privateKey: "PRIV1" });
    expect(subscriptions(d).map((s: any) => s.endpoint)).toEqual([sub(1).endpoint, sub(4).endpoint]);
  });

  it("keeps one subscription per endpoint and refuses what isn't one", () => {
    const d = `${dir}/push-subs`;
    subscribe(d, sub(1)); subscribe(d, sub(1));
    expect(subscriptions(d)).toHaveLength(1);
    expect(subscribe(d, { endpoint: "http://push.example.net/x", keys: { p256dh: "a", auth: "b" } })).toBe("not a push subscription");
    expect(subscribe(d, { endpoint: "https://push.example.net/x", keys: { p256dh: "a" } })).toBe("not a push subscription");
    unsubscribe(d, sub(1).endpoint);
    expect(subscriptions(d)).toEqual([]);
  });

  it("the board server hands out its key and keeps a page's subscription", async () => {
    put(dir + "/machine.json", { projects: [repo] });
    const { start } = await import("../core/board/server.mjs");
    const lib = fakeLib();
    const s = await start({ port: 0, dist: dir + "/dist", senders: [], pushLib: lib });
    const at = (p: string) => `http://127.0.0.1:${s.port}${p}`;
    const post = (p: string, body: unknown) => fetch(at(p), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    try {
      const key = await (await fetch(at("/api/push"))).json();
      // the keys made once (the first server here made them with the real web-push), whichever server asks later
      expect(key).toEqual({ on: true, desktop: false, desktopOn: false, key: JSON.parse(fs.readFileSync(pushDir() + "/vapid.json", "utf8")).publicKey });
      expect((await post("/api/push/subscribe", { subscription: sub(7) })).status).toBe(200);
      expect(subscriptions(pushDir()).map((x: any) => x.endpoint)).toContain(sub(7).endpoint);
      expect((await post("/api/push/subscribe", { subscription: { endpoint: "nope" } })).status).toBe(400);
      expect((await fetch(at("/api/push/subscribe"), { method: "POST", headers: { "content-type": "application/json", origin: "https://evil.example" }, body: "{}" })).status).toBe(403);
      expect((await post("/api/push/unsubscribe", { endpoint: sub(7).endpoint })).status).toBe(200);
      expect(subscriptions(pushDir()).map((x: any) => x.endpoint)).not.toContain(sub(7).endpoint);
    } finally { await s.close(); }
  });
});
