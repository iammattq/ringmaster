// The Notifications row (T59): on the laptop itself, with notify-send on, a plain line and no switch (nothing shows
// twice); without notify-send, or in any other browser, the switch; an iPhone tab says to add the board to the Home
// Screen first.
// And what an answer's notification says (T1106): the answer's words, never the designer's own, and none as they press send.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { awaitingServer, isLocal, keyBytes, needsInstall, rowFor, watchPermission } from "../board/src/notifyRow";
import { answer } from "../core/asker.mjs";
import { apply, setAskerStarter } from "../core/board/actions.mjs";
import { answerWords, check } from "../core/board/notify.mjs";
import { runsFile } from "../core/discovery.mjs";
import { projectPaths, stateFor } from "../core/paths.mjs";

describe("the Notifications row", () => {
  it("on a localhost page with the desktop's notifications, the switch turns those on and off, whatever this browser says (T108)", () => {
    expect(rowFor({ local: true, desktop: true, desktopOn: true, support: "ok", on: false })).toEqual({ kind: "switch", on: true });
    expect(rowFor({ local: true, desktop: true, desktopOn: false, support: "ok", on: true })).toEqual({ kind: "switch", on: false });
    // the browser's own permission or support doesn't matter: the board server shows them, not the browser
    expect(rowFor({ local: true, desktop: true, desktopOn: true, support: "denied", on: false })).toEqual({ kind: "switch", on: true });
    expect(rowFor({ local: true, desktop: true, desktopOn: false, support: "unsupported", on: false })).toEqual({ kind: "switch", on: false });
  });
  it("on a localhost page the switch waits for the server's answer (laptop or Web Push), elsewhere it doesn't (T108)", () => {
    expect(awaitingServer(true, null)).toBe(true);
    expect(awaitingServer(true, undefined)).toBe(true);
    expect(awaitingServer(true, { on: true, key: "k", desktop: true, desktopOn: false })).toBe(false);
    expect(awaitingServer(false, null)).toBe(false);
  });
  it("on a localhost page without notify-send, keeps the switch so the laptop still gets them", () => {
    expect(rowFor({ local: true, desktop: false, support: "ok", on: false })).toEqual({ kind: "switch", on: false });
  });
  it("over the tailnet, the switch, on or off as this browser is subscribed", () => {
    expect(rowFor({ local: false, desktop: true, support: "ok", on: true })).toEqual({ kind: "switch", on: true });
  });
  it("an iPhone's browser tab: add the board to the Home Screen first", () => {
    expect(rowFor({ local: false, desktop: true, support: "install", on: false })).toEqual({ kind: "line", text: "Add the board to your Home Screen to get notifications", on: false });
    const iphone = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
    expect(needsInstall(iphone, 5, false)).toBe(true);
    expect(needsInstall(iphone, 5, true)).toBe(false);
    expect(needsInstall("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15", 5, false)).toBe(true); // an iPad
    expect(needsInstall("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15", 0, false)).toBe(false);
    expect(needsInstall("Mozilla/5.0 (Linux; Android 15) Chrome/140 Mobile", 5, false)).toBe(false);
  });
  it("says why when it can't: blocked, unsupported, the server can't send", () => {
    expect(rowFor({ local: false, desktop: false, support: "denied", on: false }).kind).toBe("line");
    // blocked: off whatever the subscription says, so the bell never says on when nothing can arrive
    expect(rowFor({ local: false, desktop: false, support: "denied", on: true })).toEqual({ kind: "line", text: "Blocked in this browser’s settings for the board", on: false });
    expect(rowFor({ local: false, desktop: false, support: "unsupported", on: false })).toMatchObject({ text: "This browser can’t show notifications" });
    expect(rowFor({ local: false, desktop: false, support: "server-off", on: false }).kind).toBe("line");
  });
  it("knows the laptop's own addresses, and decodes the server's key", () => {
    expect(isLocal("localhost:4777")).toBe(true);
    expect(isLocal("127.0.0.1:4777")).toBe(true);
    expect(isLocal("laptop.tail1.ts.net")).toBe(false);
    expect([...keyBytes("AQID_w")]).toEqual([1, 2, 3, 255]);
  });
});

describe("following the permission", () => {
  const fakeStatus = (state: string) => {
    const fs: (() => void)[] = [];
    return { state, fs, addEventListener: (_: "change", f: () => void) => fs.push(f), removeEventListener: (_: "change", f: () => void) => fs.splice(fs.indexOf(f), 1), change(to: string) { this.state = to; for (const f of [...fs]) f(); } };
  };
  it("tells the permission at once and on each change, until stopped; the browser's prompt is default", async () => {
    const st = fakeStatus("granted"), seen: string[] = [];
    const asked: string[] = [];
    const stop = watchPermission({ query: async (d) => { asked.push(d.name); return st; } }, p => seen.push(p));
    await Promise.resolve(); await Promise.resolve();
    expect(asked).toEqual(["notifications"]);
    st.change("denied");
    st.change("prompt");
    expect(seen).toEqual(["granted", "denied", "default"]);
    stop();
    st.change("granted");
    expect(seen).toHaveLength(3);
    expect(st.fs).toHaveLength(0);
  });
  it("falls back to onchange where there's no addEventListener", async () => {
    const st: { state: string; onchange?: (() => void) | null } = { state: "default" }, seen: string[] = [];
    const stop = watchPermission({ query: async () => st }, p => seen.push(p));
    await Promise.resolve(); await Promise.resolve();
    st.state = "denied"; st.onchange?.();
    expect(seen).toEqual(["default", "denied"]);
    stop();
    expect(st.onchange).toBeNull();
  });
  it("does nothing where the Permissions API can't: none, or a query that refuses the name", async () => {
    const seen: string[] = [];
    expect(() => watchPermission(undefined, p => seen.push(p))()).not.toThrow();
    expect(() => watchPermission({}, p => seen.push(p))()).not.toThrow();
    watchPermission({ query: () => Promise.reject(new TypeError("not a valid permission name")) }, p => seen.push(p));
    await new Promise(r => setTimeout(r, 0));
    expect(seen).toEqual([]);
  });
});

describe("an answer's notification (T1106)", () => {
  type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
  const dirs: string[] = [];
  afterEach(() => { vi.unstubAllEnvs(); setAskerStarter(null as Any); for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });
  const tick = () => new Promise(r => setTimeout(r, 5)); // (the marks and the answers are told apart by the millisecond)
  /** A made-up board: `poll` one look of the notifier, what it announced; `say`, `open` and `reply` as the page and the asker do them. */
  function board() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "t1106-")), root = path.join(dir, "shed"), jobs: Any[] = [];
    dirs.push(dir);
    fs.mkdirSync(path.join(root, ".ringmaster"), { recursive: true });
    for (const [k, v] of Object.entries({ RINGMASTER_STATE_ROOT: path.join(dir, "state"), RINGMASTER_ASKER: "", CLAUDE_CONFIG_DIR: dir, CLAUDE_BIN: process.execPath, RINGMASTER_IDEAS_DIR: path.join(dir, "ideas"), RINGMASTER_PREVIEW_ROOT: path.join(dir, "previews") })) vi.stubEnv(k, v);
    setAskerStarter(((_p: unknown, job: Any) => jobs.push(job)) as Any);
    const p = projectPaths(root) as Any;
    const press = async (a: Any) => { await tick(); expect(apply(root, a, { designer: true })).toBe(""); };
    const poll = () => { const out: Any[] = []; check([{ name: p.name, root, p }], n => out.push(n)); return out.map(n => [n.title, n.body]); };
    expect(poll()).toEqual([]); // the first look only remembers
    return {
      p, poll,
      say: (text: string, followUp?: string) => press({ kind: "question", text, ...(followUp ? { followUp } : {}) }),
      open: (id: string) => press({ kind: "question-read", id }),
      reply: async (text: string) => { await tick(); await answer(p, jobs.at(-1), { sleep: async () => {}, call: async (a: Any) => ({ ok: true, text, session: a.resume ?? "s1", cost: 0 }) } as Any); },
      put: (file: string, text: string) => { const f = path.join(p.data, file); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); },
    };
  }

  it("a first question and a follow-up each announce the answer's words, none of the question's, once; nothing before there is an answer", async () => {
    const b = board();
    await b.say("How wide is the shelf?");
    expect(b.poll()).toEqual([]);
    await b.reply("**60 cm.** It fits the alcove.\n\nMore below.");
    expect(b.poll()).toEqual([["Answer · Q1", "60 cm. It fits the alcove."]]);
    expect(b.poll()).toEqual([]);
    await b.say("And how deep?", "Q1");
    expect(b.poll()).toEqual([]);
    await b.reply("30 cm.");
    expect(b.poll()).toEqual([["Answer · Q2", "30 cm."]]);
    expect(b.poll()).toEqual([]);
  });

  it("an id announced before the change stays silent", async () => {
    const b = board();
    await b.say("How wide is the shelf?");
    await b.reply("60 cm.");
    fs.writeFileSync(path.join(stateFor(b.p.name), "notified.json"), JSON.stringify(["Answer:Q1"]));
    expect(b.poll()).toEqual([]);
  });

  it("reads as plain words: bold, code, a heading, a list and a link lose their marks; a mark that is the text's own stays", () => {
    for (const [said, plain] of [
      ["**Yes.** Use *oak*, not __pine__.", "Yes. Use oak, not pine."],
      ["Run `oil --twice` on it", "Run oil --twice on it"],
      ["## Which wood\n\nOak.", "Which wood"],
      ["- **Oak**, first\n- pine", "Oak, first"], ["1. Sand it", "Sand it"], ["> Oak", "Oak"],
      ["See [the `oak` guide](https://wood.example/oak_(tree)) first", "See the oak guide first"],
      ["\n\n---\n\nOak.", "Oak."], ["```\noil --twice\n```", "oil --twice"],
      ["**Oak, and\npine.**", "Oak, and"],
      ["2**8 boards, `src/**/*.ts`, src/*.ts, __init__.py, #12 and 5 * 3", "2**8 boards, src/**/*.ts, src/*.ts, __init__.py, #12 and 5 * 3"],
      ["2 ** 8 boards, globs like **/*.ts, src/** and lib/** only", "2 ** 8 boards, globs like **/*.ts, src/** and lib/** only"],
      ["**Sand**ing costs \\*5\\* units", "Sanding costs *5* units"], ["- [x] Sanded, see [the guide][1]", "Sanded, see the guide"],
      ["See <https://wood.example/a>", "See https://wood.example/a"],
    ]) expect(answerWords(said)).toBe(plain);
  });

  it("a long first line is cut at a word, within 200 characters; one of 200 is whole", () => {
    const long = answerWords("Sand the oak board " + "and oil it ".repeat(40));
    expect(long).toMatch(/^Sand the oak board and oil it .* (and|oil|it)…$/);
    expect(long.length).toBeLessThanOrEqual(200);
    expect(long.length).toBeGreaterThan(190);
    expect(answerWords("x".repeat(200))).toBe("x".repeat(200));
    expect(answerWords("木".repeat(300))).toBe("木".repeat(199) + "…");
  });

  it("an answer with no words, or that starts with its options, says the question is answered", () => {
    for (const t of ["", " \n\n", "---", "Options:\na. Task: oil it\nb. Leave it", "\n**Options:**\na. Oil it\n\nOr tell me more."]) expect(answerWords(t)).toBe("Your question is answered");
    expect(answerWords("Oil it.\n\nOptions:\na. Task: oil it")).toBe("Oil it.");
  });

  it("an answer in a card's chat is cleaned the same way", () => {
    const b = board(), line = (min: number, from: string, text: string) => JSON.stringify({ at: `2026-12-27T10:0${min}:00.000Z`, from, text }) + "\n";
    b.put("card-chats/T12.jsonl", line(1, "you", "Which paint?") + line(2, "host", "\n## **Matt** white, see [the tin](https://paint.example)\nTwo coats."));
    b.put("card-chats/T13.jsonl", line(1, "you", "Which brush?"));
    expect(b.poll()).toEqual([["Answer · T12", "Matt white, see the tin"]]);
  });

  /** A brainstorm of three turns whose third answer is there, not yet announced. */
  const third = async () => {
    const b = board();
    await b.say("How wide is the shelf?"); await b.reply("60 cm."); b.poll();
    await b.say("And how deep?", "Q1"); await b.reply("30 cm."); b.poll();
    await b.say("Which wood?", "Q1"); await b.reply("Oak.");
    return b;
  };
  it("sending in a brainstorm whose last answer was opened before it was announced announces nothing; the answer to that comes once", async () => {
    const b = await third();
    await b.open("Q1");
    expect(b.poll()).toEqual([]);
    await b.say("What finish?", "Q1");
    expect(b.poll()).toEqual([]);
    await b.reply("Oil.");
    expect(b.poll()).toEqual([["Answer · Q4", "Oil."]]);
    expect(b.poll()).toEqual([]);
  });
  it("one that came after they last looked is still announced when they send without opening it", async () => {
    const b = await third();
    await b.open("Q1");
    await b.say("What finish?", "Q1"); await b.reply("Oil."); // not opened, not announced yet
    await b.say("How many coats?", "Q1");
    expect(b.poll()).toEqual([["Answer · Q4", "Oil."]]);
  });

  it("a study made from what a chat is about isn't titled with the designer's own message; one with its own title is", () => {
    const b = board(), run = (id: string, more: Any) => ({ id, idea: "Q1", kind: "research", piece: id, name: id, round: 1, startedAt: "2026-12-27T10:00:00.000Z", endedAt: "2026-12-27T10:05:00.000Z", ...more });
    const polled = (r: Any) => { fs.mkdirSync(path.dirname(runsFile(b.p)), { recursive: true }); fs.writeFileSync(runsFile(b.p), JSON.stringify({ n: 1, runs: [r] })); return b.poll(); };
    b.put("questions.json", JSON.stringify([{ id: "Q1", at: "2026-12-27T09:00:00.000Z", text: "How do  shelves bend?\nMine does." }]));
    expect(polled(run("W1", { state: "stopped", title: "How do shelves bend?" }))).toEqual([["Answer · Q1", "Your study stopped"]]);
    expect(polled(run("W2", { state: "done", title: "How do shelves bend?" }))).toEqual([["Answer · Q1", "Your study is ready"]]);
    expect(polled(run("W3", { state: "done", title: "Bending in oak" }))).toEqual([["Answer · Q1", "Bending in oak is ready"]]);
  });
});
