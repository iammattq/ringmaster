// T433: `ringmaster reply --stop` relays a designer's stop word for word plus one fixed line, and marks every instruction
// the PM relayed earlier on the card as superseded; the member's hook (core/member-notes.mjs) says so again when its
// session starts (a compaction, a restart), so a stale instruction a compacted summary kept can't block its work.
// A card is its branch (round 1): a stop never voids another card's lines, nor shows in a session on another branch.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { CORE, dir, repo, state, env, data, write, claudeRuns } from "./helpers/harness";
import { delta, RINGS } from "../core/checkin.mjs";
import { formatBellLine } from "../core/pm-interactive.mjs";
import { openAsks } from "../core/open-asks.mjs";
import { stopMember } from "../core/card-note.mjs";
import { projectPaths } from "../core/paths.mjs";

const T2 = "t262-ending-audition", T1 = "t250-ending-music";
const reply = (...a: string[]) => spawnSync("node", [CORE + "/reply.mjs", ...a], { env: env(), encoding: "utf8", cwd: repo });
const lines = (who: string) => fs.readFileSync(data(`inbox/${who}.jsonl`), "utf8").trim().split("\n").map(l => JSON.parse(l));
const inbox = (who: string, ...ls: object[]) => write(data(`inbox/${who}.jsonl`), ls.map(l => JSON.stringify(l)).join("\n") + "\n");
const add = (l: object) => fs.appendFileSync(data("inbox/eng3.jsonl"), JSON.stringify(l) + "\n");
/** The member opened on `branch` (the registry's last record, as ringmaster team writes it on every open). */
const openedOn = (branch: string) => write(`${state}/sessions.json`, { members: [], last: { eng3: { session: "x", branch, task: "-", at: 1 } } });
/** A worktree stand-in checked out on `branch`, for the member's hook. */
const tree = (branch: string) => {
  const t = `${dir}/wt-${branch}`;
  if (!fs.existsSync(t)) execFileSync("git", ["init", "-q", "-b", branch, t]);
  return t;
};
const hook = (input: Record<string, unknown>, branch = T2) => {
  const cwd = tree(branch);
  const r = spawnSync("node", [CORE + "/member-notes.mjs"], { env: env({ REPORT_NAME: "eng3" }), encoding: "utf8", cwd, input: JSON.stringify({ cwd, session_id: "s1", ...input }) });
  expect(r.status, r.stderr).toBe(0);
  return r.stdout ? JSON.parse(r.stdout) : null;
};
const context = (o: any) => o?.hookSpecificOutput?.additionalContext ?? "";
const FIXED = "Commit and stop; do nothing else.";
const words = "put the audition page in front of me… whatever state it's in";

describe("reply --stop (T433)", () => {
  beforeEach(() => {
    claudeRuns("eng3");
    openedOn(T2);
    inbox("eng3",
      { at: "2026-12-04T19:00:00Z", kind: "answer", text: "an instruction on the last card" },
      { at: "2026-12-04T19:30:00Z", kind: "progress", text: "T262 started" },
      { at: "2026-12-04T20:00:00Z", kind: "answer", text: "Designer: … Don't republish; I'm putting the current study in front of them" },
      { at: "2026-12-04T20:05:00Z", kind: "answer", back: true, notice: "rebase", text: "main moved; rebase" },
      { at: "2026-12-04T20:10:00Z", kind: "answer", back: true, text: "run the touched tests and republish" },
    );
  });

  it("sends the designer's words unchanged, then the one fixed line, nothing else", () => {
    const r = reply("--stop", "eng3", words);
    expect(r.status, r.stderr).toBe(0);
    const s = lines("eng3").at(-1);
    expect(s).toMatchObject({ kind: "answer", stop: true, said: words, text: `${words}\n\n${FIXED}`, branch: T2 });
    expect(s.back).toBeUndefined();
    expect(r.stdout).toContain("the designer's stop, verbatim");
  });

  it("marks every instruction relayed earlier on the card superseded: not the last card's, not a harness notice", () => {
    expect(reply("--stop", "eng3", words).status).toBe(0);
    expect(lines("eng3").at(-1).supersedes).toEqual(["2026-12-04T20:00:00Z", "2026-12-04T20:10:00Z"]);
  });

  it("every reply line carries the card's branch", () => {
    expect(reply("eng3", "port 4790").status).toBe(0);
    expect(lines("eng3").at(-1)).toMatchObject({ text: "port 4790", branch: T2 });
  });

  it("goes alone: not with --back, --why or --branch, not to the asker", () => {
    expect(reply("--stop", "--back", "--why", "review", "--class", "requirement", "eng3", words).status).toBe(2);
    expect(reply("--stop", "--why", "review", "eng3", words).status).toBe(2);
    expect(reply("--stop", "--branch", T1, "eng3", words).status).toBe(2);
    expect(reply("--stop", "asker", words).status).toBe(2);
    expect(lines("eng3").some(l => l.stop)).toBe(false);
  });

  it("shows the stop as the designer's words while the member works; an unseen voided line shows as void", () => {
    hook({ hook_event_name: "PostToolUse" }); // the session starts counting here
    add({ at: "2026-12-04T20:20:00Z", kind: "answer", text: "and open it" });
    expect(reply("--stop", "eng3", words).status).toBe(0);
    const seen = context(hook({ hook_event_name: "PostToolUse" }));
    expect(seen).toContain(`The designer stops you (their words, relayed unchanged): ${words}\n\n${FIXED}`);
    expect(seen).toContain("Void, superseded by the designer's stop: and open it");
  });

  it("while the member works on another card, a stop for T2 is not shown; it shows in a session on T2 (round 3)", () => {
    hook({ hook_event_name: "PostToolUse" }, T1); // a session on T1 starts counting here
    expect(reply("--stop", "eng3", words).status).toBe(0); // the registry still says T2
    add({ at: "2026-12-04T20:30:00Z", kind: "answer", branch: T1, text: "T1: carry on" });
    const t1 = context(hook({ hook_event_name: "PostToolUse" }, T1));
    expect(t1).toContain("The PM answers: T1: carry on");
    expect(t1).not.toContain("The designer stops you");
    expect(t1).not.toContain(words);
    hook({ hook_event_name: "PostToolUse", session_id: "s2" }, T2); // a session on T2 starts counting here
    add({ at: "2026-12-04T20:40:00Z", kind: "answer", branch: T2, stop: true, said: "stop again", supersedes: [], text: `stop again\n\n${FIXED}` });
    expect(context(hook({ hook_event_name: "PostToolUse", session_id: "s2" }, T2))).toContain("The designer stops you (their words, relayed unchanged): stop again");
  });

  it("after a simulated restart and after a compaction, the earlier instructions read as superseded", () => {
    expect(reply("--stop", "eng3", words).status).toBe(0);
    for (const start of [{ source: "startup", session_id: "s2" }, { source: "compact" }, { source: "resume", session_id: "s3" }]) {
      const note = context(hook({ hook_event_name: "SessionStart", ...start }));
      expect(note).toContain(words);
      expect(note).toContain(FIXED);
      expect(note).toMatch(/Superseded by that stop, so void: the 2 instructions/);
      expect(note).toContain("Don't republish");
      expect(note).toContain("run the touched tests and republish");
      expect(note).not.toContain("an instruction on the last card");
      expect(note).toContain("Nothing has come after it");
    }
  });

  it("what the PM sends after the stop stands; a fresh card says nothing", () => {
    expect(reply("--stop", "eng3", words).status).toBe(0);
    expect(reply("eng3", "The designer asks: republish the study").status).toBe(0);
    const note = context(hook({ hook_event_name: "SessionStart", source: "startup", session_id: "s2" }));
    expect(note).toContain("What the PM sent after the stop stands (1)");
    expect(note).toContain("republish the study");
    add({ at: "2026-12-04T22:00:00Z", kind: "progress", text: "T263 started" });
    expect(hook({ hook_event_name: "SessionStart", source: "startup", session_id: "s4" }, "t263-next")).toBeNull();
  });

  it("a second stop keeps the first stop's words", () => {
    expect(reply("--stop", "eng3", words).status).toBe(0);
    expect(reply("--stop", "eng3", "and leave the bass as it is").status).toBe(0);
    const note = context(hook({ hook_event_name: "SessionStart", source: "compact" }));
    expect(note).toContain(words);
    expect(note).toContain("Then the designer stopped this card");
    expect(note).toContain("and leave the bass as it is");
  });

  it("a stop stays on its card: stop on T2, resume T1 with no fresh start, no note; a stop on T1 leaves T2's lines alone", () => {
    expect(reply("eng3", "T2: try the softer bass").status).toBe(0);
    expect(reply("--stop", "eng3", words).status).toBe(0);
    // CONTINUE/RESUME back to T1: ringmaster team records the open, but writes no "<ID> started"
    openedOn(T1);
    expect(hook({ hook_event_name: "SessionStart", source: "resume", session_id: "s5" }, T1)).toBeNull();
    expect(reply("eng3", "T1: republish the ending study").status).toBe(0);
    expect(reply("--stop", "eng3", "stop T1 as well").status).toBe(0);
    expect(lines("eng3").at(-1).supersedes).toEqual([lines("eng3").at(-2).at]);
    // back on T2, its note names its own stop only, and T1's stop voids none of T2's lines
    const t2 = context(hook({ hook_event_name: "SessionStart", source: "resume", session_id: "s6" }, T2));
    expect(t2).toContain(words);
    expect(t2).not.toContain("stop T1 as well");
    expect(t2).not.toContain("republish the ending study");
    const t1 = context(hook({ hook_event_name: "SessionStart", source: "resume", session_id: "s7" }, T1));
    expect(t1).toContain("stop T1 as well");
    expect(t1).not.toContain(words);
    expect(t1).not.toContain("try the softer bass");
  });

  it("a re-brief on the same branch is a new card: the stop before its fresh start no longer holds (round 2)", () => {
    expect(reply("--stop", "eng3", words).status).toBe(0);
    add({ at: "2026-12-04T21:00:00Z", kind: "progress", text: "T262 started", branch: T2 });
    expect(hook({ hook_event_name: "SessionStart", source: "startup", session_id: "s8" })).toBeNull();
    expect(reply("eng3", "the new brief's first answer").status).toBe(0);
    expect(reply("--stop", "eng3", "stop the new one").status).toBe(0);
    expect(lines("eng3").at(-1).supersedes).toEqual([lines("eng3").at(-2).at]);
    const note = context(hook({ hook_event_name: "SessionStart", source: "compact" }));
    expect(note).toContain("stop the new one");
    expect(note).not.toContain(words);
  });

  it("on a detached HEAD (mid-rebase) the hook takes the branch the member was opened on (round 2)", () => {
    expect(reply("eng3", "and open it").status).toBe(0);
    expect(reply("--stop", "eng3", words).status).toBe(0);
    const t = `${dir}/wt-detached`;
    execFileSync("git", ["init", "-q", "-b", T2, t]);
    execFileSync("git", ["-C", t, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "x"]);
    execFileSync("git", ["-C", t, "checkout", "-q", "--detach"]);
    const run = (input: object) => spawnSync("node", [CORE + "/member-notes.mjs"], { env: env({ REPORT_NAME: "eng3" }), encoding: "utf8", cwd: t, input: JSON.stringify({ cwd: t, session_id: "s9", ...input }) });
    expect(context(JSON.parse(run({ hook_event_name: "SessionStart", source: "compact" }).stdout))).toContain(words);
  });

  it("refuses a stop when no card resolves for the member: exit 2, nothing recorded (round 2)", () => {
    write(`${state}/sessions.json`, { members: [] });
    const r = reply("--stop", "eng3", words);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("no branch is recorded for eng3");
    expect(lines("eng3").some(l => l.stop)).toBe(false);
  });

  it("a send-back is tagged with the branch it resumes: none when the last done names none", () => {
    add({ at: "2026-12-04T21:00:00Z", kind: "done", text: "T262: done" });
    expect(reply("--back", "--why", "review", "--class", "requirement", "eng3", "fix the bass").status).toBe(0);
    expect(lines("eng3").at(-1).branch).toBeUndefined();
  });

  it("untagged lines from before branches were recorded count only after the card's latest boundary", () => {
    inbox("eng3",
      { at: "2026-12-04T19:30:00Z", kind: "progress", text: "T262 started" },
      { at: "2026-12-04T19:40:00Z", kind: "answer", text: "legacy, then the member went to another card" },
      { at: "2026-12-04T19:50:00Z", kind: "done", text: "T250: done", branch: T1 },
      { at: "2026-12-04T19:55:00Z", kind: "progress", text: `resumed in its slot on ${T2}` },
      { at: "2026-12-04T20:00:00Z", kind: "answer", text: "legacy, on this card" },
    );
    expect(reply("--stop", "eng3", words).status).toBe(0);
    expect(lines("eng3").at(-1).supersedes).toEqual(["2026-12-04T20:00:00Z"]);
  });

  it("a card with no stop says nothing at session start", () => {
    expect(hook({ hook_event_name: "SessionStart", source: "compact" })).toBeNull();
  });
});

describe("the card chat's Stop (T452 step 7)", () => {
  it("reaches reply --stop with the designer's words byte for byte: spaces, quotes, newlines, no model, no draft", () => {
    claudeRuns("eng3");
    openedOn(T2);
    inbox("eng3", { at: "2026-12-04T19:30:00Z", kind: "progress", text: "T262 started" });
    write(data("taken.json"), [{ id: "T262", text: "the ending audition", at: "2026-12-04T19:00:00Z" }]);
    const typed = "  Stop — don't republish;   I'm showing \"v2\" now…\n(really) $HOME `x` ";
    const run = (a: string[]) => { const r = reply(...a); return { ok: r.status === 0, out: r.stderr }; };
    const s = { member: "eng3", branch: T2, state: "working", onCard: true, reviewing: false, price: null, held: 0 };
    expect(stopMember(projectPaths(repo), "T262", typed, { state: s, reply: run })).toBe("");
    const line = lines("eng3").at(-1);
    expect(line.said).toBe(typed);
    expect(line.text).toBe(`${typed}\n\n${FIXED}`);
  });

  it("words that read as flags (--back, --branch) after -- are the stop's words, not flags", () => {
    claudeRuns("eng3");
    openedOn(T2);
    inbox("eng3", { at: "2026-12-04T19:30:00Z", kind: "progress", text: "T262 started" });
    for (const w of ["--back", "--branch", "--why review"]) {
      const r = reply("--stop", "eng3", "--", w);
      expect(r.status, r.stderr).toBe(0);
      expect(lines("eng3").at(-1)).toMatchObject({ stop: true, said: w });
      expect(lines("eng3").at(-1).back).toBeUndefined();
    }
  });

  it("a card-chat note to a working member answers none of its open questions: the PM's next reply still does", () => {
    claudeRuns("eng3");
    openedOn(T2);
    inbox("eng3", { at: "2026-12-04T19:30:00Z", kind: "question", text: "T262: which take?" });
    const n = reply("--card-note", "eng3", "--", "The designer, in T262's card chat: louder");
    expect(n.status, n.stderr).toBe(0);
    expect(lines("eng3").at(-1)).toMatchObject({ kind: "answer", cardNote: true, text: "The designer, in T262's card chat: louder", branch: T2 });
    expect(n.stdout).toContain("the designer's card-chat note");
    const a = reply("eng3", "take two");
    expect(a.status, a.stderr).toBe(0);
    expect(a.stdout).toContain('answers its question "T262: which take?"');
    expect(reply("--card-note", "--back", "--why", "review", "--class", "requirement", "eng3", "x").status).toBe(2);
    expect(reply("--card-note", "asker", "x").stderr).toContain("--card-note is for a member");
  });
});

describe("PM end and acknowledgment (T705)", () => {
  const waiting = (kind: string, agent = "codex") => {
    write(state + "/sessions.json", { members: [{ name: "eng3", slot: true, branch: T2 }],
      last: { eng3: { session: "thread", branch: T2, task: "-", at: 1, agent } } });
    inbox("eng3", { at: new Date().toISOString(), kind, text: "waiting", branch: T2 });
  };

  it("refuses to end an Antigravity slot without recording a stop", () => {
    waiting("blocked", "agy");
    const before = lines("eng3");
    const r = reply("--end", "eng3", "already taken");
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("--end is not supported for Antigravity");
    expect(lines("eng3")).toEqual(before);
  });

  it("ends a blocked Codex slot without resuming", () => {
    waiting("blocked");
    const r = reply("--end", "eng3", "already taken");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("without resuming");
    expect(lines("eng3").at(-1)).toMatchObject({ kind: "answer", end: true, text: "stop now, no report: already taken", branch: T2 });
    expect(fs.existsSync(state + "/member-notes/eng3.json")).toBe(false);
  });

  it("delivers the end to Claude like an ordinary reply", () => {
    openedOn(T2);
    claudeRuns("eng3");
    inbox("eng3", { kind: "progress", text: "T262 started" });
    hook({ hook_event_name: "PostToolUse" });
    expect(reply("--end", "eng3", "taken").status).toBe(0);
    expect(context(hook({ hook_event_name: "PostToolUse" }))).toContain("stop now, no report: taken");
  });

  it("an acknowledgment leaves a designer stop in force on resume", () => {
    openedOn(T2);
    expect(reply("--stop", "eng3", words).status).toBe(0);
    add({ at: new Date().toISOString(), kind: "blocked", text: "waiting", branch: T2 });
    expect(reply("--ack", "eng3").status).toBe(0);
    expect(context(hook({ hook_event_name: "SessionStart", source: "resume" }))).toContain("Nothing has come after it");
  });

  it.each(["blocked", "question"])("closes a %s without a message or resume", kind => {
    waiting(kind);
    hook({ hook_event_name: "PostToolUse" });
    const asks = () => openAsks({ inbox: data("inbox"), board: data("team-status.json") });
    const check = () => delta({}, { heads: {}, people: {}, answers: {}, runs: {}, pc: { last: [] },
      inbox: { eng3: { n: lines("eng3").length, agent: "codex", tail: lines("eng3").map(l => JSON.stringify(l)) } } });
    expect(asks()).toHaveLength(1);
    for (const bell of [check()[0], formatBellLine({ kind: "member", who: "eng3", said: kind, text: "waiting" }, {}, "codex")]) {
      expect(bell).toContain('ringmaster reply eng3 "<answer>" resumes Codex');
      expect(bell).toContain("ringmaster reply --ack eng3 closes this without a run");
      expect(bell).toContain('ringmaster reply --end eng3 "<why>"');
    }
    const r = reply("--ack", "eng3");
    expect(asks()).toEqual([]);
    expect(check().some(l => RINGS.test(l))).toBe(false);
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("without sending");
    expect(lines("eng3").at(-1)).toMatchObject({ kind: "ack", branch: T2 });
    expect(context(hook({ hook_event_name: "PostToolUse" }))).toBe("");
    expect(reply("--ack", "eng3").stdout).toContain("no open");
    expect(lines("eng3")).toHaveLength(2);
  });
});
