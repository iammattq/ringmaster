// T452: the card chat's line to the builder (core/card-note.mjs). Send note delivers by the builder's state (working:
// sent through `reply`; idle or exited: held; no builder or merged: kept on the card; done and in review: to the PM),
// every note gives the PM one bell line, Wake sends the held notes through `reply --wake`, Stop runs `reply --stop` with
// the designer's words unchanged. `reply` and the member's process are stubbed; git and the transcripts are scratch.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { appendLine, cardChats, draftOf, thread } from "../core/card-chat.mjs";
import { dropMergedNotes, heldNotes, forMember, memberState, pauseCard, pausedOn, priceOf, resumeCard, sendNote, stopMember, wakeNotes, wakePrice, withBuilders } from "../core/card-note.mjs";
import { projectPaths } from "../core/paths.mjs";
import { readState } from "../core/board/state.mjs";

let dir: string, root: string, projects: string;
let p: ReturnType<typeof projectPaths>;
const NOW = "2026-12-05T15:00:00.000Z";
const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v)); };
const lines = (f: string, l: unknown[]) => put(f, l.map(x => JSON.stringify(x)).join("\n") + "\n");
const data = (rel: string) => path.join(p.data, rel);
const tree = () => path.join(dir, "proj-team/eng2");

/** git as memberState asks it: the card's branch open (unmerged), in main, or gone. */
const gitAt = (where: "open" | "in main" | "gone") => (args: string[]) =>
  args[0] === "rev-parse" ? (args.at(-1) === "refs/heads/t7-rim" ? where !== "gone" : args.at(-1) === "refs/heads/main")
  : args[0] === "merge-base" ? where === "in main" : false;
const deps = (run: { alive: boolean; status?: string }, where: "open" | "in main" | "gone" = "open", now = Date.parse(NOW)) =>
  ({ running: () => run, git: gitAt(where), projects, now });
/** A `reply` stub that records what it was run with. */
const replies = () => { const runs: string[][] = []; return { runs, reply: (a: string[]) => { runs.push(a); return { ok: true, out: "" }; } }; };
const notes = () => thread(p, "T7").filter((l: any) => l.from === "note");

/** A transcript in the member's worktree folder: its last reply at `at` with `context` tokens. */
function transcript(session: string, context: number, at: string, model = "claude-opus-5-5") {
  const usage = { input_tokens: 4, cache_read_input_tokens: context - 1004, cache_creation_input_tokens: 1000 };
  lines(path.join(projects, tree().replace(/[^A-Za-z0-9]/g, "-"), `${session}.jsonl`), [
    { type: "user", timestamp: "2026-12-05T13:00:00.000Z", message: { role: "user", content: "go" } },
    { type: "assistant", timestamp: at, message: { role: "assistant", model, usage, content: [{ type: "text", text: "ok" }] } },
    { type: "system", subtype: "turn_duration", timestamp: at },
  ]);
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "t452-"));
  root = path.join(dir, "proj");
  projects = path.join(dir, "claude-projects");
  put(path.join(root, ".ringmaster/config.json"), { name: "t452-proj" });
  vi.stubEnv("RINGMASTER_STATE_ROOT", path.join(dir, "state"));
  p = projectPaths(root);
  put(data("taken.json"), [{ id: "T7", text: "the rim should glow", at: "2026-12-05T10:00:00.000Z" }]);
  put(data("tasks/T7-rim.md"), "# T7: The rim glows\n");
  put(path.join(dir, "state/t452-proj/sessions.json"), {
    members: [{ name: "eng2", tree: tree(), slot: true }],
    history: { eng2: [{ session: "s-7", branch: "t7-rim", task: "private/tasks/T7-rim.md", at: 1 }] },
    last: { eng2: { session: "s-7", branch: "t7-rim", task: "private/tasks/T7-rim.md", at: 1 } },
  });
  lines(data("inbox/eng2.jsonl"), [{ at: "2026-12-05T10:01:00.000Z", kind: "progress", text: "T7 started", branch: "t7-rim" }]);
});
afterEach(() => { vi.unstubAllEnvs(); fs.rmSync(dir, { recursive: true, force: true }); });

describe("the host's draft (step 1)", () => {
  it("strips Note for the builder and Scope from the shown answer and keeps them as draft and scope", () => {
    expect(draftOf("Blue reads better.\n\nNote for the builder: make the rim blue\nScope: changes the brief")).toEqual({ text: "Blue reads better.", draft: "make the rim blue", scope: true });
    expect(draftOf("Just an answer.")).toEqual({ text: "Just an answer." });
    appendLine(p, "T7", { at: NOW, from: "host", text: "Sure.\nNote for the builder: thicker rim" });
    expect(thread(p, "T7").at(-1)).toMatchObject({ from: "host", text: "Sure.", draft: "thicker rim" });
    expect(thread(p, "T7").at(-1).scope).toBeUndefined();
  });
});

describe("the builder's state (step 2)", () => {
  it("none with no member; working, idle and exited from its process; merged reads none", () => {
    expect(memberState(p, "T8", deps({ alive: true }))).toMatchObject({ member: null, state: "none" });
    expect(memberState(p, "T7", deps({ alive: true, status: "working" }))).toMatchObject({ member: "eng2", branch: "t7-rim", state: "working", onCard: true, reviewing: false, price: null });
    expect(memberState(p, "T7", deps({ alive: true, status: "idle" })).state).toBe("idle");
    expect(memberState(p, "T7", deps({ alive: false })).state).toBe("exited");
    expect(memberState(p, "T7", deps({ alive: true }, "gone")).state).toBe("none");
    // in main with a done on it: merged
    fs.appendFileSync(data("inbox/eng2.jsonl"), JSON.stringify({ at: NOW, kind: "done", text: "T7 landed", branch: "t7-rim" }) + "\n");
    expect(memberState(p, "T7", deps({ alive: false }, "in main")).state).toBe("none");
  });

  it("without a status, the transcript says: a turn still open is working, one ended by turn_duration is idle", () => {
    transcript("s-7", 50_000, "2026-12-05T14:50:00.000Z");
    expect(memberState(p, "T7", deps({ alive: true })).state).toBe("idle");
    fs.appendFileSync(path.join(projects, tree().replace(/[^A-Za-z0-9]/g, "-"), "s-7.jsonl"), JSON.stringify({ type: "user", timestamp: "2026-12-05T14:55:00.000Z", message: { role: "user", content: "next" } }) + "\n");
    expect(memberState(p, "T7", deps({ alive: true })).state).toBe("working");
  });

  it("off the card when its last open is another branch", () => {
    const reg = JSON.parse(fs.readFileSync(path.join(dir, "state/t452-proj/sessions.json"), "utf8"));
    reg.last.eng2 = { session: "s-9", branch: "t9-other", task: "private/tasks/T9-other.md", at: 2 };
    put(path.join(dir, "state/t452-proj/sessions.json"), reg);
    expect(memberState(p, "T7", deps({ alive: true, status: "working" })).onCard).toBe(false);
  });

  it("reviewing: done on the branch, no send-back since, not merged; a send-back ends it", () => {
    fs.appendFileSync(data("inbox/eng2.jsonl"), JSON.stringify({ at: NOW, kind: "done", text: "T7 landed", branch: "t7-rim" }) + "\n");
    expect(memberState(p, "T7", deps({ alive: false })).reviewing).toBe(true);
    fs.appendFileSync(data("inbox/eng2.jsonl"), JSON.stringify({ at: NOW, kind: "answer", back: true, text: "thicker", branch: "t7-rim" }) + "\n");
    expect(memberState(p, "T7", deps({ alive: false })).reviewing).toBe(false);
  });

  it("prices a wake: under 60 minutes the context read plus 2K out, past it 0.7 of the context written to the 1-hour cache (T456)", () => {
    // claude-opus-5-5: read 0.2, output 20, write1h 8 per million
    expect(wakePrice(100_000, 5)).toBe(0.06);
    expect(wakePrice(100_000, 61)).toBe(0.56);
    expect(wakePrice(100_000, 5, "claude-sonnet-5-5")).toBe(0.03);
    transcript("s-7", 100_000, "2026-12-05T14:50:00.000Z");
    const file = path.join(projects, tree().replace(/[^A-Za-z0-9]/g, "-"), "s-7.jsonl");
    expect(priceOf(file, Date.parse(NOW))).toEqual({ usd: 0.06, context: 100_000, minutes: 10, model: "claude-opus-5-5" });
    expect(priceOf(file, Date.parse("2026-12-05T16:00:00.000Z"))?.usd).toBe(0.56);
    // idle: the live transcript; exited: the conversation recorded for the card; working: no price
    expect(memberState(p, "T7", deps({ alive: true, status: "idle" })).price).toBe(0.06);
    expect(memberState(p, "T7", deps({ alive: false })).price).toBe(0.06);
    expect(memberState(p, "T7", deps({ alive: true, status: "working" })).price).toBeNull();
  });

  it("a finished or closed card's brief reads none without asking git or the process (a board push stays cheap)", () => {
    appendLine(p, "T7", { at: NOW, from: "you", text: "thicker?" });
    put(data("taken.json"), [{ id: "T7", text: "the rim should glow", at: "2026-12-05T10:00:00.000Z", finished: true }]);
    const boom = () => { throw new Error("asked"); };
    const out = withBuilders(p, cardChats(p), { running: boom, git: boom, projects, now: Date.parse(NOW) });
    expect(out.T7).toMatchObject({ n: 1, member: "eng2", state: "none", onCard: false, price: null, held: 0 });
  });

  it.each(["finished", "closed"])("retires a held note once on an already %s card", where => {
    appendLine(p, "T7", { at: NOW, from: "note", text: "thicker", status: "held", member: "eng2" });
    put(data("taken.json"), [{ id: "T7", [where]: true }]);
    const before = thread(p, "T7");
    expect(withBuilders(p, cardChats(p)).T7.held).toBe(0);
    expect(heldNotes(p, "T7")).toEqual([]);
    expect(thread(p, "T7")).toEqual(before);
    for (let i = 0; i < 2; i++) dropMergedNotes(p, "T7", where);
    expect(thread(p, "T7")).toMatchObject([
      { from: "note", text: "thicker", status: "card" },
      { from: "host", text: expect.stringContaining(`card ${where}`) },
    ]);
  });

  it("the chats' brief gains the builder (step 9)", () => {
    appendLine(p, "T7", { at: NOW, from: "you", text: "thicker?" });
    const out = withBuilders(p, cardChats(p), deps({ alive: true, status: "working" }));
    expect(out.T7).toMatchObject({ n: 1, member: "eng2", state: "working", onCard: true, price: null, held: 0 });
    expect(out.T7.reviewing).toBeUndefined();
  });
});

describe("Send note (steps 3, 4, 8)", () => {
  const state = (s: Record<string, unknown>) => ({ member: "eng2", branch: "t7-rim", state: "working", onCard: true, reviewing: false, price: null, held: 0, ...s });

  it("working on the card: sent through reply as the designer's words, and the PM's bell line says sent", () => {
    const r = replies(), rung: any[] = [];
    expect(sendNote(p, "T7", "  make it thicker ", { state: state({}), reply: r.reply, ring: l => rung.push(l), now: NOW })).toBe("");
    expect(r.runs).toEqual([["--card-note", "eng2", "--", "The designer, in T7's card chat: make it thicker"]]);
    expect(notes()).toEqual([{ at: NOW, from: "note", text: "make it thicker", status: "sent", member: "eng2", deliveredAt: NOW, via: "send" }]);
    expect(rung).toEqual([{ kind: "card-note", id: "T7", member: "eng2", text: "make it thicker", scope: false, delivered: "sent" }]);
  });

  it("idle, exited, or working on another card: held, no reply", () => {
    for (const s of [state({ state: "idle" }), state({ state: "exited" }), state({ onCard: false })]) {
      const r = replies();
      expect(sendNote(p, "T7", "a note", { state: s, reply: r.reply, now: NOW })).toBe("");
      expect(r.runs).toEqual([]);
    }
    expect(notes().map((l: any) => l.status)).toEqual(["held", "held", "held"]);
  });

  it("no builder (or merged): kept on the card for the brief", () => {
    const r = replies(), rung: any[] = [];
    expect(sendNote(p, "T7", "later: cream", { state: state({ member: null, state: "none" }), reply: r.reply, ring: l => rung.push(l), now: NOW })).toBe("");
    expect(r.runs).toEqual([]);
    expect(notes()).toEqual([{ at: NOW, from: "note", text: "later: cream", status: "card" }]);
    expect(rung[0]).toMatchObject({ member: null, delivered: "card" });
  });

  it("done and in the PM's review: to the PM (delivered pm), not the member; Wake is refused with why", () => {
    const r = replies(), rung: any[] = [];
    const s = state({ state: "exited", reviewing: true, held: 1 });
    expect(sendNote(p, "T7", "the rim is off-centre", { state: s, reply: r.reply, ring: l => rung.push(l), now: NOW })).toBe("");
    expect(r.runs).toEqual([]);
    expect(notes()[0]).toMatchObject({ status: "pm", member: "eng2" });
    expect(rung[0]).toMatchObject({ delivered: "pm", member: "eng2" });
    expect(wakeNotes(p, "T7", { state: s, reply: r.reply })).toContain("the PM's review is running");
    expect(r.runs).toEqual([]);
  });

  it("scope from the host's draft when the action gives none; the bell line carries 200 characters", () => {
    appendLine(p, "T7", { at: NOW, from: "host", text: "OK.\nNote for the builder: drop the glow\nScope: changes the brief" });
    const r = replies(), rung: any[] = [];
    const long = "x".repeat(300);
    expect(sendNote(p, "T7", long, { state: state({}), reply: r.reply, ring: l => rung.push(l), now: NOW })).toBe("");
    expect(r.runs[0][3]).toContain("(This changes the brief: the PM updates it.)");
    expect(rung[0]).toMatchObject({ scope: true, text: "x".repeat(200) });
    // the draft is used once: the next note has no scope unless it says so
    expect(sendNote(p, "T7", "and more", { state: state({}), reply: r.reply, ring: l => rung.push(l), now: NOW })).toBe("");
    expect(rung[1].scope).toBe(false);
    expect(sendNote(p, "T7", "scoped", { scope: true, state: state({}), reply: r.reply, ring: l => rung.push(l), now: NOW })).toBe("");
    expect(rung[2].scope).toBe(true);
  });

  it("a bad card id is refused before the builder's state is read", () => {
    const r = replies();
    for (const bad of ["../x", "", "T99"]) {
      expect(sendNote(p, bad, "x", { reply: r.reply })).toContain("isn't a card");
      expect(wakeNotes(p, bad, { reply: r.reply })).toContain("isn't a card");
      expect(stopMember(p, bad, "stop", { reply: r.reply })).toContain("isn't a card");
    }
    expect(r.runs).toEqual([]);
  });

  it("a reply that fails records nothing and rings nothing; empty notes and unknown cards are refused", () => {
    const rung: any[] = [];
    expect(sendNote(p, "T7", "x", { state: state({}), reply: () => ({ ok: false, out: "boom" }), ring: l => rung.push(l) })).toContain("didn't reach eng2: boom");
    expect(sendNote(p, "T7", "   ", { state: state({}), reply: replies().reply })).toBe("an empty note");
    expect(sendNote(p, "T99", "x", { state: state({}), reply: replies().reply })).toContain("isn't a card");
    expect(notes()).toEqual([]);
    expect(rung).toEqual([]);
  });
});

describe("Wake (step 5) and Stop (step 7)", () => {
  const hold = (...texts: string[]) => texts.forEach((t, i) => appendLine(p, "T7", { at: `2026-12-05T14:0${i}:00.000Z`, from: "note", text: t, status: "held", member: "eng2" }));

  it("counts only current notes on a read-only board without locking or rewriting the chat", () => {
    const branch = "t7-rim";
    const target = { project: p.project, session: "s-7", branch, id: "T7", key: "aaa" };
    appendLine(p, "T7", { at: NOW, from: "note", text: "old", status: "held", member: "eng2", target });
    lines(data("inbox/eng2.jsonl"), [
      { at: "1", kind: "answer", branch, target },
      { at: "2", kind: "answer", branch, stop: true, supersedes: ["1"] },
    ]);
    hold("new");
    const before = thread(p, "T7");
    const mkdir = vi.spyOn(fs, "mkdirSync");
    try {
      expect(readState(root, { readOnly: true }).cardChats.T7.held).toBe(1);
      expect(mkdir).not.toHaveBeenCalledWith(data(".asker.lock"));
      expect(thread(p, "T7")).toEqual(before);
    } finally { mkdir.mockRestore(); }
    expect(readState(root).cardChats.T7.held).toBe(1);
    expect(notes().map(n => n.status)).toEqual(["cancelled", "held"]);
  });

  it("cancels stopped Codex keys before Wake even if the worker exited before its hook ran", () => {
    const branch = "t7-rim", codex = { project: p.project, session: "s-7", branch };
    const state = { member: "eng2", branch, codex, state: "exited", onCard: true, held: 2 };
    const add = (key: string) => {
      const target = { ...codex, id: "T7", key };
      appendLine(p, "T7", { at: key, from: "note", text: key, status: "held", member: "eng2", target });
      return target;
    };
    lines(data("inbox/eng2.jsonl"), [
      { at: "1", kind: "answer", branch, target: add("aaa") },
      { at: "2", kind: "answer", branch, targets: [add("bbb")] },
      { at: "3", kind: "answer", branch, stop: true, supersedes: ["1", "2"] },
    ]);
    const r = replies();
    expect(wakeNotes(p, "T7", { state, reply: r.reply })).toContain("no held notes");
    expect(r.runs).toEqual([]);
    expect(notes().map(n => n.status)).toEqual(["cancelled", "cancelled"]);
    add("ccc");
    expect(heldNotes(p, "T7")).toHaveLength(1);
    expect(wakeNotes(p, "T7", { state, reply: r.reply })).toBe("");
    expect(r.runs[0].at(-1)).toBe("pending-note T7 ccc");
  });

  it("sends the held notes through reply --wake on the card's branch and marks them sent by wake", () => {
    hold("thicker", "and cream");
    const r = replies();
    const s = { member: "eng2", branch: "t7-rim", state: "idle", onCard: true, reviewing: false, price: 0.06, held: 2 };
    expect(wakeNotes(p, "T7", { state: s, reply: r.reply, now: NOW })).toBe("");
    expect(r.runs).toEqual([["--wake", "--branch", "t7-rim", "eng2", "--", forMember("T7", [{ text: "thicker" }, { text: "and cream" }])]]);
    expect(r.runs[0][5]).toBe("The designer's notes from T7's card chat:\n- thicker\n- and cream");
    expect(notes().map((l: any) => [l.status, l.via, l.deliveredAt])).toEqual([["sent", "wake", NOW], ["sent", "wake", NOW]]);
  });

  it("refuses with nothing held, no builder, or an idle member on another card; an exited one wakes from any card", () => {
    const r = replies();
    const s = { member: "eng2", branch: "t7-rim", state: "idle", onCard: true, reviewing: false, price: 0.06, held: 0 };
    expect(wakeNotes(p, "T7", { state: s, reply: r.reply })).toContain("no held notes");
    expect(wakeNotes(p, "T7", { state: { ...s, state: "none", held: 1 }, reply: r.reply })).toContain("no builder to wake");
    expect(wakeNotes(p, "T7", { state: { ...s, onCard: false, held: 1 }, reply: r.reply })).toContain("on another card");
    expect(r.runs).toEqual([]);
    hold("thicker");
    expect(wakeNotes(p, "T7", { state: { ...s, state: "exited", onCard: false, held: 1 }, reply: r.reply })).toBe("");
    expect(r.runs).toHaveLength(1);
  });

  it("a wake that fails leaves the notes held", () => {
    hold("thicker");
    const s = { member: "eng2", branch: "t7-rim", state: "exited", onCard: true, reviewing: false, price: 0.8, held: 1 };
    expect(wakeNotes(p, "T7", { state: s, reply: () => ({ ok: false, out: "no conversation" }) })).toContain("wasn't woken: no conversation");
    expect(notes()[0].status).toBe("held");
  });

  it("Pause marks the started card with the designer's words, and tells a member on it to commit and stop; Resume takes it off and sends the member on", () => {
    const taken = () => JSON.parse(fs.readFileSync(data("taken.json"), "utf8"));
    put(data("taken.json"), [{ id: "T7", text: "the rim", at: NOW, tier: "L" }]);
    const r = replies(), s = { member: "eng2", branch: "t7-rim", state: "working", onCard: true, reviewing: false, price: null, held: 0 };
    expect(pauseCard(p, "T7", "  ", { state: s, reply: r.reply })).toContain("needs your words");
    expect(pauseCard(p, "T7", " frame rate first ", { state: s, reply: r.reply, now: NOW })).toBe("");
    expect(r.runs).toEqual([["--stop", "eng2", "--", " frame rate first "]]);
    expect(pausedOn(p, "T7")).toEqual({ at: NOW, why: "frame rate first" });
    expect(taken()[0]).toMatchObject({ id: "T7", tier: "L", paused: { why: "frame rate first" } });
    // resumed: a member still there is told; one whose Claude ended has its conversation resumed
    const rings: string[] = [];
    expect(resumeCard(p, "T7", { state: { ...s, state: "idle" }, reply: r.reply })).toBe("");
    expect(r.runs[1]).toEqual(["eng2", "--", 'The designer resumed T7 (paused: "frame rate first"). Carry on from where you stopped.']);
    expect(pausedOn(p, "T7")).toBeNull();
    expect(taken()[0]).toEqual({ id: "T7", text: "the rim", at: NOW, tier: "L" });
    expect(resumeCard(p, "T7", { state: s, reply: r.reply })).toBe("T7 isn't paused");
    pauseCard(p, "T7", "later", { state: { ...s, state: "exited" }, reply: r.reply });
    expect(r.runs).toHaveLength(2); // no one working on it: nothing sent
    expect(resumeCard(p, "T7", { state: { ...s, state: "exited" }, reply: r.reply })).toBe("");
    expect(r.runs[2].slice(0, 4)).toEqual(["--wake", "--branch", "t7-rim", "eng2"]);
    expect(rings).toEqual([]);
  });
  it("Pause with no one on the card sends nothing; Resume then marks it to be started; a member that can't be told leaves it as it was", () => {
    put(data("taken.json"), [{ id: "T7", text: "the rim", at: NOW, tier: "L" }, { id: "T8", text: "done", at: NOW, finished: { at: NOW } }]);
    const r = replies(), none = { member: null, branch: null, state: "none", onCard: false, reviewing: false, price: null, held: 0 };
    expect(pauseCard(p, "T8", "x", { state: none, reply: r.reply })).toBe("T8 isn't started, so there is nothing to pause");
    expect(pauseCard(p, "T7", "waits for the PC", { state: none, reply: r.reply })).toBe("");
    expect(r.runs).toEqual([]);
    let starts = 0;
    expect(resumeCard(p, "T7", { state: none, reply: r.reply, start: () => starts++, now: NOW })).toBe("");
    expect(starts).toBe(1);
    expect(JSON.parse(fs.readFileSync(data("taken.json"), "utf8"))[0]).toEqual({ id: "T7", text: "the rim", at: NOW, tier: "L", start: { at: NOW } });
    expect(pauseCard(p, "T7", "waits for the PC", { state: none, reply: r.reply })).toBe(""); // paused again: no longer to be started
    expect(JSON.parse(fs.readFileSync(data("taken.json"), "utf8"))[0].start).toBeUndefined();
    resumeCard(p, "T7", { state: none, reply: r.reply });
    const no = () => ({ ok: false, out: "no conversation" }), on = { ...none, member: "eng2", branch: "t7-rim", state: "working", onCard: true };
    expect(pauseCard(p, "T7", "x", { state: on, reply: no })).toContain("didn't reach eng2, so T7 isn't paused");
    expect(pausedOn(p, "T7")).toBeNull();
    pauseCard(p, "T7", "x", { state: none });
    expect(resumeCard(p, "T7", { state: { ...on, state: "exited" }, reply: no })).toContain("stays paused: no conversation");
    expect(pausedOn(p, "T7")).toMatchObject({ why: "x" });
  });

  it("Stop runs reply --stop with the words byte for byte, only while the member works or idles on this card", () => {
    const words = "  Stop — don't republish;   I'm showing \"v2\" now…\n(really) ";
    const r = replies();
    const s = { member: "eng2", branch: "t7-rim", state: "working", onCard: true, reviewing: false, price: null, held: 0 };
    expect(stopMember(p, "T7", words, { state: s, reply: r.reply })).toBe("");
    expect(stopMember(p, "T7", words, { state: { ...s, state: "idle" }, reply: r.reply })).toBe("");
    expect(r.runs).toEqual([["--stop", "eng2", "--", words], ["--stop", "eng2", "--", words]]);
    expect(stopMember(p, "T7", words, { state: { ...s, state: "exited" }, reply: r.reply })).toContain("has ended");
    expect(stopMember(p, "T7", words, { state: { ...s, onCard: false }, reply: r.reply })).toContain("on another card");
    expect(stopMember(p, "T7", "  ", { state: s, reply: r.reply })).toBe("a stop needs your words");
    expect(r.runs).toHaveLength(2);
    // nothing of a stop goes on the card's thread
    expect(thread(p, "T7")).toEqual([]);
  });
});
