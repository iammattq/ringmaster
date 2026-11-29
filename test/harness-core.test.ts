// The harness core, run as the hooks and the CLI run it, against a scratch project (test/helpers/harness.ts): the guards,
// the watchdog, report.sh, the team, next.mjs, init, the units and the merge guard. The slow CLI runs are in harness-sync
// and harness-pc-start-*: T126 split harness.test.ts so a suite job's workers share it.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ROOT, CORE, BIN, dir, repo, state, env, PM, data, write, read, config, guard, transcript, git } from "./helpers/harness";

describe("pm-guard", () => {
  it("does nothing outside the PM, or on a second stop", () => {
    write(data("decisions-answers.json"), { D1: "yes" });
    expect(guard({}, {})).toBe("");
    expect(guard({ stop_hook_active: true })).toBe("");
    expect(guard({})).toContain("D1");
  });

  it("never sends the PM back for an answer the doorbell rang with the same words; one it didn't comes with its words (T85)", () => {
    write(data("decisions-answers.json"), { D1: "Merge", D2: "Blue: the darker one", L3: "Good" });
    write(state + "/bell-rung.json", { D1: "Merge", L3: "Good, earlier" });
    write(state + "/bell-rung-at.json", { D1: new Date().toISOString(), L3: new Date().toISOString() });
    const g = guard({});
    expect(g).toContain('The designer answered on the board: D2 "Blue: the darker one"; L3 "Good".');
    expect(g).not.toContain("D1");
    const now = new Date().toISOString(), old = new Date(Date.now() - 31 * 60_000).toISOString();
    write(state + "/bell-rung.json", { D1: "Merge", D2: "Blue: the darker one", L3: "Good" });
    write(state + "/bell-rung-at.json", { D1: now, D2: now, L3: now });
    expect(guard({})).toBe("");
    // rung over 30 minutes ago and still sitting there: listed again (T85 review)
    write(state + "/bell-rung-at.json", { D1: old, D2: now, L3: now });
    expect(guard({})).toContain('The designer answered on the board: D1 "Merge".');
    // a routine answer the doorbell holds for the PM's idle (bell-pending.json): not listed until it has sat 30 minutes
    write(data("decisions-answers.json"), { L4: "Good" });
    write(state + "/bell-pending.json", [{ act: { kind: "clear", id: "L4", answers: [["L4", "Good"]] }, at: now }]);
    expect(guard({})).toBe("");
    write(state + "/bell-pending.json", [{ act: { kind: "clear", id: "L4", answers: [["L4", "Good"]] }, at: old }]);
    expect(guard({})).toContain('L4 "Good"');
  });

  it("leaves an answer a merge is held for green on to the harness while it stands; a changed one comes back (T156)", () => {
    write(data("decisions-answers.json"), { D7: "Merge", L7: "Good", L9: "Good" });
    write(state + "/held-merges.json", [
      { branch: "feature/t7", id: "D7", args: ["feature/t7", "D7", "--expect", "Merge", "--look-expect", "Good"], answers: { D7: "Merge", L7: "Good" }, at: new Date(Date.now() - 3 * 3600_000).toISOString() },
      // an entry from before `answers`: its --expect stands for it
      { branch: "feature/t9", id: "L9", args: ["feature/t9", "L9", "--expect", "Good"], at: new Date().toISOString() },
    ]);
    expect(guard({})).toBe("");
    write(data("decisions-answers.json"), { D7: "Not yet", L7: "Good", L9: "Good" });
    expect(guard({})).toContain('The designer answered on the board: D7 "Not yet".');
  });

  it("leaves an answer to a member's permission prompt to its hook (HF6)", () => {
    write(data("decisions.json"), { decide: [], look: [], run: [{ id: "P-eng7-42", what: "w", commands: ["git push"], auto: "permission" }] });
    write(data("decisions-answers.json"), { "P-eng7-42": "Allow" });
    expect(guard({})).not.toContain("P-eng7-42");
  });

  it("caps the PM's context once per threshold per session, and posts a warning (not a run item), gone with the session", () => {
    const warn = () => read(`${state}/context-warning.json`);
    const t = transcript(260_000);
    const first = guard({ session_id: "s1", transcript_path: t });
    expect(first).toContain("Context over 250k");
    expect(first).toContain("From 300k the board offers the designer Restart PM");
    expect(first).not.toContain("/clear");
    expect(read(data("decisions.json")).run).toEqual([]);
    expect(warn().run).toMatchObject({ id: "W-pm-context", title: "PM context over 250k", commands: ["/compact"], context: 260_000 });
    expect(warn().run.what).toContain(".ringmaster/PM-HANDOFF.md");
    // T50: at the first cap Restart PM isn't on the board yet (it shows from red, 300k): the words say when it comes
    expect(warn().run.what).toContain("At 300k the ring turns red and Restart PM appears in the PM's vitals at the top of the board");
    expect(warn().run.what).not.toContain("Press Restart PM");
    // D255: the card never suggests /clear, at either cap; /compact stays, with the difference in one line (T47)
    expect(JSON.stringify(warn().run)).not.toContain("/clear");
    expect(warn().run.note).toBe("/compact instead keeps this conversation, with a summary in place of its history.");
    expect(guard({ session_id: "s1", transcript_path: t })).toBe("");
    const atRed = guard({ session_id: "s1", transcript_path: transcript(310_000) });
    expect(atRed).toContain("Context over 300k");
    // D255: the PM is never told to suggest /clear; it updates the handoff, the board offers Restart PM
    expect(atRed).toContain("bring .ringmaster/PM-HANDOFF.md up to date now. The board offers the designer Restart PM");
    expect(atRed).not.toContain("/clear");
    expect(warn().run.title).toBe("PM context over 300k");
    // at red the warning says to press it; still no /clear
    expect(warn().run.what).toContain("Press Restart PM in the PM's vitals at the top of the board");
    expect(JSON.stringify(warn().run)).not.toContain("/clear");
    expect(warn().run.context).toBe(310_000);
    // T101: at red the card has no Not now, and every stop sends the PM back until its handoff is newer than red
    expect(warn().run.dismiss).toBe(false);
    expect(guard({ session_id: "s1", transcript_path: transcript(310_000) })).toContain("you're sent back at every stop until it's done");
    write(data("PM-HANDOFF.md"), "# handoff\n");
    // the same session still over the cap keeps the card, and with the handoff done the PM isn't sent back
    expect(guard({ session_id: "s1", transcript_path: transcript(310_000) })).toBe("");
    expect(fs.existsSync(`${state}/context-warning.json`)).toBe(true);
    // a new session (cleared or restarted) removes it
    expect(guard({ session_id: "s2", transcript_path: transcript(100_000) })).toBe("");
    expect(fs.existsSync(`${state}/context-warning.json`)).toBe(false);
  });

  it("keeps the 300k card up whatever happens to it, and keeps sending the PM back until its handoff is updated (T101)", () => {
    const t = transcript(320_000);
    expect(guard({ session_id: "s1", transcript_path: t })).toContain("Context over 300k");
    // removed, or Not now on it: it is back (and shown) at the next stop
    fs.rmSync(`${state}/context-warning.json`);
    write(data("watch-dismissed.json"), [{ id: "W-pm-context", title: "PM context over 300k" }]);
    // putting it off ("a restart can wait until T50 merges") is no answer: sent back again
    expect(guard({ session_id: "s1", transcript_path: t, last_assistant_message: "A restart can wait until T50 merges." })).toContain("no merge or other work waits for it");
    const card = read(`${state}/context-warning.json`).run;
    expect(card).toMatchObject({ id: "W-pm-context", dismiss: false });
    expect(card.note).toContain("no Not now");
    const { notDismissed } = require(CORE + "/queue-lib.mjs");
    expect(notDismissed([card], read(data("watch-dismissed.json")))).toHaveLength(1);
    expect(guard({ session_id: "s1", transcript_path: t })).toContain("Context over 300k");
    write(data("PM-HANDOFF.md"), "# handoff\n");
    expect(guard({ session_id: "s1", transcript_path: t })).toBe("");
    expect(fs.existsSync(`${state}/context-warning.json`)).toBe(true);
  });

  it("names the handoff in the project's data folder, wherever the config puts it", () => {
    config({ dataDir: "private" });
    write(path.join(repo, "private/team-status.json"), { updated: new Date().toISOString(), people: [] });
    expect(guard({ session_id: "s1", transcript_path: transcript(260_000) })).toContain("bring private/PM-HANDOFF.md up to date");
    const w = read(`${state}/context-warning.json`).run.what;
    expect(w).toContain("its handoff (private/PM-HANDOFF.md) up to date");
    expect(w).not.toContain(".ringmaster/");
  });

  it("removes the warning when the context is back under the first cap in the same session", () => {
    guard({ session_id: "s1", transcript_path: transcript(260_000) });
    expect(fs.existsSync(`${state}/context-warning.json`)).toBe(true);
    guard({ session_id: "s1", transcript_path: transcript(100_000) });
    expect(fs.existsSync(`${state}/context-warning.json`)).toBe(false);
  });

  it("sends the PM back once for a member's unanswered question or blocker, and not after a reply", () => {
    const ago = (m: number) => new Date(Date.now() - m * 60000).toISOString();
    const inbox = (who: string, ...lines: object[]) => write(data(`inbox/${who}.jsonl`), lines.map(l => JSON.stringify(l) + "\n").join(""));
    inbox("eng10", { at: ago(7), kind: "progress", text: "step 1" }, { at: ago(6), kind: "question", text: "which port?" });
    inbox("eng3", { at: ago(2), kind: "blocked", text: "the PC is down" });
    inbox("eng4", { at: ago(60), kind: "question", text: "x?" }, { at: ago(50), kind: "answer", text: "y" });
    inbox("eng5", { at: ago(3 * 24 * 60), kind: "question", text: "long ago" });
    const r = guard({});
    expect(r).toContain('eng10 asked 6m ago: "which port?"');
    expect(r).toContain('eng3 is blocked (2m ago): "the PC is down"');
    expect(r).toContain("ringmaster reply <member>");
    expect(r).not.toContain("eng4");
    expect(r).not.toContain("long ago");
    expect(guard({ stop_hook_active: true })).toBe("");
    // a member on a task is nudged however old its question
    write(data("team-status.json"), { updated: new Date().toISOString(), people: [{ who: "eng5 (Opus)", now: "T9: x" }], done: [] });
    expect(guard({})).toContain('eng5 asked 4320m ago: "long ago"');
    execFileSync("bash", [BIN, "reply", "eng10", "4790"], { env: env() });
    execFileSync("bash", [BIN, "reply", "eng3", "it's up"], { env: env() });
    execFileSync("bash", [BIN, "reply", "eng5", "done"], { env: env() });
    expect(guard({})).toBe("");
  });

  it("sends a promise back once, to become a mechanism", () => {
    expect(guard({ last_assistant_message: "Sorry. From now on I'll check the board first." })).toContain('"From now on"');
    expect(guard({ stop_hook_active: true, last_assistant_message: "From now on, yes." })).toBe("");
    expect(guard({ last_assistant_message: "Merged; the board is current." })).toBe("");
    const f = path.join(dir, "p.jsonl");
    fs.writeFileSync(f, JSON.stringify({ message: { role: "assistant", content: [{ type: "text", text: "I should have asked." }] } }) + "\n");
    expect(guard({ transcript_path: f })).toContain("I should have");
  });

  it("sends an ask left in chat back once, unless the turn put a decide or run item on the queue (T101)", () => {
    // the PM's own last lines from the v0.3.0 review
    for (const said of ["Should I start T50 now?", "Say if you want the old board kept.", "T92's merge needs your go.", "Can you send the PC's address?"])
      expect(guard({ last_assistant_message: said }), said).toMatch(/an ask left in chat is lost there/);
    expect(guard({ stop_hook_active: true, last_assistant_message: "Should I merge?" })).toBe("");
    expect(guard({ last_assistant_message: "Merged T92; the board is current." })).toBe("");
    // a turn that filed it: the decide (ringmaster ask) or a run item written to decisions.json, after the turn's prompt
    const turn = (command: string, prompt = "go") => {
      const f = path.join(dir, "turn.jsonl");
      const lines = [
        { message: { role: "assistant", content: [{ type: "tool_use", name: "Bash", input: { command: "ringmaster ask '{}'" } }] } },
        { message: { role: "user", content: prompt } },
        { message: { role: "assistant", content: [{ type: "tool_use", name: "Bash", input: { command } }] } },
        { message: { role: "user", content: [{ type: "tool_result", content: "ok" }] } },
        { message: { role: "assistant", content: [{ type: "text", text: "D400 is on the queue. Should I hold T50 meanwhile?" }] } },
      ];
      fs.writeFileSync(f, lines.map(l => JSON.stringify(l)).join("\n") + "\n");
      return guard({ transcript_path: f });
    };
    expect(turn(`ringmaster ask '{"id":"D400"}'`)).toBe("");
    expect(turn(`node -e "const q=JSON.parse(fs.readFileSync('private/decisions.json'));q.run.push(x);fs.writeFileSync('private/decisions.json',JSON.stringify(q))"`)).toBe("");
    // an ask before this turn's prompt doesn't count, nor does reading the queue
    expect(turn("git status")).toMatch(/You wrote "Should I"/);
    expect(turn("cat private/decisions.json")).toMatch(/You wrote "Should I"/);
    // an /ask turn (the doorbell's frame): an offer at the end is what the frame asks for, and nothing can be filed there
    expect(turn("git status", "Question from the designer. Answer it; don't act. If an action would follow, end with a one-line offer.\n\nwhy is eng3 idle?")).toBe("");
  });

  it("the ask check reads only the PM's own words: not quoted text, not a > block, not 'let me know' (T101)", () => {
    expect(guard({ last_assistant_message: 'eng3 asked "Should I rebase first?"; I answered yes with ringmaster reply.' })).toBe("");
    expect(guard({ last_assistant_message: "eng3 asked \u201cshall I keep the old card?\u201d and got its answer." })).toBe("");
    expect(guard({ last_assistant_message: "eng4 is blocked:\n> Can you send the PC's address?\nI answered it." })).toBe("");
    expect(guard({ last_assistant_message: "Told eng5 to let me know if the suite fails." })).toBe("");
    // a fenced block (a member's message pasted whole): its lines aren't the PM's, backticks inside or not
    expect(guard({ last_assistant_message: "eng3 wrote:\n```\nShould I rebase first?\nCan you send the `pnpm` log?\n```\nAnswered with ringmaster reply." })).toBe("");
    // the PM's own ask beside a quote still counts
    expect(guard({ last_assistant_message: 'eng3 asked "which port?". Should I answer 4790?' })).toMatch(/You wrote "Should I"/);
  });

  it("raises each watchdog alarm once, and again if it comes back", () => {
    const run = { id: "W-eng1", title: "eng1 silent 20 min: check its window", what: "", commands: [] };
    write(data("watch.json"), { runs: [run] });
    expect(guard({})).toContain("eng1 silent 20 min");
    expect(guard({})).toBe("");
    write(data("watch.json"), { runs: [] });
    expect(guard({})).toBe("");
    write(data("watch.json"), { runs: [run] });
    expect(guard({})).toContain("eng1 silent");
  });

  it("flags an old board, and reads the data folder the config names", () => {
    write(data("team-status.json"), { updated: new Date(Date.now() - 40 * 60000).toISOString(), people: [{ who: "eng1", now: "T1: x" }] });
    expect(guard({})).toContain("The board (.ringmaster/team-status.json) was last updated 40 min ago");
    config({ dataDir: "docs" });
    write(path.join(repo, "docs/decisions-answers.json"), { D9: "no" });
    write(path.join(repo, "docs/team-status.json"), { updated: new Date().toISOString(), people: [] });
    expect(guard({})).toBe('PM guard: The designer answered on the board: D9 "no". Act on each, then clear it with ringmaster answer <id>.');
  });

  it("says once when the PM's doorbell runs an older harness version than the current one", () => {
    fs.mkdirSync(dir + "/h/releases/bbbb", { recursive: true });
    fs.symlinkSync("releases/bbbb", dir + "/h/current");
    write(state + "/doorbell.json", { version: "bbbb" });
    expect(guard({})).toBe("");
    write(state + "/doorbell.json", { version: "aaaa" });
    expect(guard({})).toContain("Your doorbell runs an older harness version (aaaa; current is bbbb)");
    expect(guard({})).toBe("");
    // from a checkout (no version), nothing to say
    write(state + "/doorbell.json", { version: null });
    expect(guard({})).toBe("");
  });

  it("the doorbell is behind only when its own files differ between releases, not on every new harness version (HF1)", () => {
    const rel = (v: string, files: Record<string, string>) => { for (const [f, c] of Object.entries(files)) write(`${dir}/h/releases/${v}/doorbell/${f}`, c); };
    rel("aaaa", { "hooks/a.ts": "one", ".claude-plugin/plugin.json": "{}", ".claude-plugin/types/x.d.ts": "old build" });
    rel("bbbb", { "hooks/a.ts": "one", ".claude-plugin/plugin.json": "{}", ".claude-plugin/types/x.d.ts": "new build", "node_modules/m/i.js": "x" });
    rel("cccc", { "hooks/a.ts": "two", ".claude-plugin/plugin.json": "{}" });
    fs.symlinkSync("releases/bbbb", dir + "/h/current");
    write(state + "/doorbell.json", { version: "aaaa" });
    expect(guard({})).toBe("");
    fs.rmSync(dir + "/h/current"); fs.symlinkSync("releases/cccc", dir + "/h/current");
    expect(guard({})).toContain("Your doorbell runs an older harness version (aaaa; current is cccc)");
  });

  it("says it once per session and doorbell version, not again when current moves on (T65)", () => {
    const rel = (v: string, body: string) => write(`${dir}/h/releases/${v}/doorbell/hooks/a.ts`, body);
    rel("aaaa", "one"); rel("bbbb", "two"); rel("cccc", "three");
    fs.symlinkSync("releases/bbbb", dir + "/h/current");
    write(state + "/doorbell.json", { version: "aaaa" });
    expect(guard({ session_id: "s1" })).toContain("Your doorbell runs an older harness version (aaaa; current is bbbb)");
    expect(guard({ session_id: "s1" })).toBe("");
    // a merge moves current: the same session's doorbell is no older than it was
    fs.rmSync(dir + "/h/current"); fs.symlinkSync("releases/cccc", dir + "/h/current");
    expect(guard({ session_id: "s1" })).toBe("");
    // a new session (a restart onto an older copy) is told again
    expect(guard({ session_id: "s2" })).toContain("older harness version (aaaa; current is cccc)");
  });

  it("sends the PM back while a queued card waits with no hold; quiet when all are held or none are queued", () => {
    write(data("next.json"), [{ category: "feature", at: "t", text: "a", id: "T30" }, { category: "feature", at: "t", text: "b", id: "T31" }, { category: "feature", at: "t", text: "c", id: "T29", hold: { reason: "after LY4", at: "t" } }]);
    expect(guard({})).toBe('PM guard: 2 queued cards are waiting with no reason: T30, T31. Start each one that doesn\'t conflict with running work (ringmaster next take <id>), or hold it: ringmaster next hold <id> "<reason>".');
    expect(guard({ stop_hook_active: true })).toBe("");
    // every stop, not once: a card still waiting is still a reason
    expect(guard({})).toContain("T30, T31");
    write(data("next.json"), [{ category: "feature", at: "t", text: "a", id: "T30", hold: { reason: "x", at: "t" } }, { category: "feature", at: "t", text: "b", id: "T31" }]);
    expect(guard({})).toContain("1 queued card is waiting with no reason: T31.");
    write(data("next.json"), [{ category: "feature", at: "t", text: "a", id: "T30", hold: { reason: "x", at: "t" } }]);
    expect(guard({})).toBe("");
    write(data("next.json"), []);
    expect(guard({})).toBe("");
    fs.rmSync(data("next.json"));
    expect(guard({})).toBe("");
  });

  it("sends the PM back when a hold's reason names a known card its --after doesn't list (T116)", () => {
    // T12 finished: its taken card says so (T131: a done line naming it no longer makes it known)
    write(data("taken.json"), [{ id: "T87", text: "running", at: "t" }, { id: "T12", text: "the rim", at: "t", finished: { by: "merge", at: "t" } }]);
    write(data("team-status.json"), { updated: new Date().toISOString(), people: [] });
    const held = (reason: string, after?: string[]) => ({ reason, at: "t", ...(after ? { after } : {}) });
    write(data("next.json"), [
      { category: "feature", at: "t", text: "a", id: "T30", hold: held("after T87 and T12") },
      { category: "feature", at: "t", text: "b", id: "T31", hold: held("after T87 and T12", ["T87"]) },
      // linked; an unknown code (LY4) can't be linked; the automatic hold names its own; a plain reason names none
      { category: "feature", at: "t", text: "c", id: "T32", hold: held("after T87, then LY4", ["T87"]) },
      { category: "feature", at: "t", text: "d", id: "T33", hold: { reason: "after T87, one harness card at a time", at: "t", auto: { after: "T87", why: "H" } } },
      { category: "feature", at: "t", text: "e", id: "T34", hold: held("waits on the designer") },
      // its own code in its reason: never asked for (--after refuses it)
      { category: "feature", at: "t", text: "f", id: "T35", hold: held("T35's chips wait on T87", ["T87"]) },
    ]);
    expect(guard({})).toBe('PM guard: A hold\'s reason names cards its --after doesn\'t list: T30 names T87, T12; T31 names T12. Re-hold each with them linked, so the board shows their state: ringmaster next hold <id> "<reason>" --after <ids>.');
    execFileSync("node", [CORE + "/next.mjs", "hold", "T30", "after T87 and T12", "--after", "T87,T12"], { env: env(PM) });
    execFileSync("node", [CORE + "/next.mjs", "hold", "T31", "after T87", "--after", "T87"], { env: env(PM) });
    expect(guard({})).toBe("");
  });

  it("runs the project's own guards, one reason a line, and says when one fails", () => {
    write(path.join(repo, "guards/tags.mjs"), `let s = ""; process.stdin.on("data", d => s += d).on("end", () => { const i = JSON.parse(s); console.log("Tag v1 has no release (" + (i.session_id ?? "") + ")"); console.log(""); console.log("second line"); });`);
    write(path.join(repo, "guards/broken.mjs"), "throw new Error('no gh here')");
    config({ extraGuards: ["guards/tags.mjs"] });
    const why = guard({ session_id: "s9" });
    expect(why).toContain("Tag v1 has no release (s9) second line");
    config({ extraGuards: ["guards/broken.mjs"] });
    expect(guard({})).toContain("The project's guard guards/broken.mjs failed");
  });
});

describe("context limits", () => {
  it("the doorbell compacts the PM from 120k (D-PMctx), and anyway from 400k; members stay at 200k", () => {
    const l = read(CORE + "/settings/context-limits.json");
    // T63: the warning's second cap is the ring's red (300k); the PM compacts at a finishing point from 120k (D-PMctx,
    // superseding D-T81context's 200k), under both. The top-level compactAt is the PM's; the members' is their own
    expect(l.caps).toEqual([250000, 300000]);
    expect(l.compactAt).toBe(120000);
    expect(l.members.compactAt).toBe(200000);
    expect(l.compactAt).toBeLessThan(Math.min(...l.caps));
    expect(l.compactBy).toBe(400000);
  });

  it("after its first compaction the PM compacts 80k past its floor, and from 170k anyway (T142, D-review080)", () => {
    const l = read(CORE + "/settings/context-limits.json");
    expect(l.compactAfter).toBe(80000);
    expect(l.compactForce).toBe(170000);
    expect(l.compactForce).toBeLessThan(Math.min(...l.caps));
    expect(l.compactForce).toBeLessThan(l.compactBy);
  });
});

describe("watchdog", () => {
  /** A worktree whose last commit was `mins` minutes ago. */
  function tree(name: string, mins: number) {
    const t = path.join(dir, name);
    fs.mkdirSync(t);
    const date = new Date(Date.now() - mins * 60000).toISOString();
    const g = (...a: string[]) => execFileSync("git", ["-C", t, ...a], { env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date }, stdio: "pipe" });
    g("init", "-q", "-b", "work");
    g("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "x");
    return t;
  }
  const watch = (busy = "") => {
    fs.mkdirSync(dir + "/locks", { recursive: true });
    fs.writeFileSync(dir + "/locks/heavy-pc.who", busy);
    execFileSync("node", [CORE + "/watchdog.mjs"], { env: env() });
    return read(data("watch.json"));
  };

  it("flags a person with a task who has been silent 15 minutes, once, and nobody else", () => {
    config({ busyFiles: dir + "/locks/heavy*.who" });
    write(data("team-status.json"), { people: [
      { who: "eng1 (x)", tree: tree("eng1", 40), now: "a task" },
      { who: "eng2", tree: tree("eng2", 40) },
      { who: "eng3", tree: tree("eng3", 2), now: "a task" },
      { who: "PM", now: "the PM" },
    ] });
    const w = watch();
    expect(w.runs.map((r: { id: string }) => r.id)).toEqual(["W-eng1"]);
    expect(w.runs[0].what).toContain("isn't running");
    // no conversation recorded for it: nothing to resume (a bare --continue would pick up whatever ran there last, MP1)
    expect(w.runs[0].commands).toEqual([]);
    expect(w.people.eng1.state).toBe("stopped");
    expect(w.people.eng2.state).toBe("idle");
    expect(w.people.PM).toBeUndefined();
    // the holder of a busy lock (the config's busyFiles) is quiet on purpose
    const busy = watch("eng1 perf (pid 1, since 07:00:00)");
    expect(busy.runs).toEqual([]);
    expect(busy.people.eng1.busy).toBe(true);
    expect(read(data("team-status.json")).people[0].lastSeen).toBeUndefined();
  });

  // T180: incidents on the metrics log, once per raise
  const incidents = () => { try { return fs.readFileSync(data("metrics/events.jsonl"), "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l)).filter(e => e.kind === "incident"); } catch { return []; } };

  it("logs a member alarm as an incident once per raise, not each tick it stays up (T180)", () => {
    write(data("team-status.json"), { people: [{ who: "eng1", tree: tree("eng1", 40) }] });
    expect(watch().runs).toEqual([]);
    write(data("team-status.json"), { people: [{ who: "eng1", tree: path.join(dir, "eng1"), now: "a task" }] });
    expect(watch().runs.map((r: { id: string }) => r.id)).toEqual(["W-eng1"]);
    watch();
    expect(incidents()).toEqual([expect.objectContaining({ kind: "incident", area: "harness", what: expect.stringMatching(/^W-eng1: eng1 silent \d+ min: check its window$/) })]);
    // cleared (no task), then raised again: a second incident
    write(data("team-status.json"), { people: [{ who: "eng1", tree: path.join(dir, "eng1") }] });
    expect(watch().runs).toEqual([]);
    write(data("team-status.json"), { people: [{ who: "eng1", tree: path.join(dir, "eng1"), now: "a task" }] });
    watch();
    expect(incidents()).toHaveLength(2);
    // --dry logs nothing
    execFileSync("node", [CORE + "/watchdog.mjs", "--dry"], { env: env() });
    expect(incidents()).toHaveLength(2);
  });

  it("the first tick after a deploy (no incidents.json) seeds the alarms already up without logging them (T180)", () => {
    write(data("team-status.json"), { people: [{ who: "eng1", tree: tree("eng1", 40), now: "a task" }] });
    expect(watch().runs.map((r: { id: string }) => r.id)).toEqual(["W-eng1"]);
    watch();
    expect(incidents()).toEqual([]);
    write(data("team-status.json"), { people: [{ who: "eng1", tree: path.join(dir, "eng1") }] });
    watch();
    write(data("team-status.json"), { people: [{ who: "eng1", tree: path.join(dir, "eng1"), now: "a task" }] });
    watch();
    expect(incidents()).toEqual([expect.objectContaining({ area: "harness", what: expect.stringMatching(/^W-eng1: /) })]);
  });

  it("logs the board service's restarts since the last tick, in the machine's Ringmaster project alone (T180)", () => {
    write(data("team-status.json"), { people: [] });
    const n = (v: string) => { write(dir + "/nrestarts", v); write(dir + "/systemctl", `#!/bin/sh\ncat ${dir}/nrestarts\n`); fs.chmodSync(dir + "/systemctl", 0o755); };
    const tick = () => execFileSync("node", [CORE + "/watchdog.mjs"], { env: env({ WATCHDOG_SYSTEMCTL: dir + "/systemctl" }) });
    n("4");
    // not the source project: never read
    write(dir + "/machine.json", { source: dir + "/elsewhere" });
    tick(); n("6"); tick();
    expect(incidents()).toEqual([]);
    write(dir + "/machine.json", { source: repo });
    // the first reading is a baseline
    tick();
    expect(incidents()).toEqual([]);
    n("9"); tick(); tick();
    expect(incidents()).toEqual([expect.objectContaining({ area: "board", what: "ringmaster-board.service restarted 3 times (NRestarts 6 → 9)" })]);
    // a reboot resets the count: a new baseline, no incident; then a rise from it
    n("0"); tick(); n("1"); tick();
    expect(incidents().map((i: { what: string }) => i.what)).toEqual(["ringmaster-board.service restarted 3 times (NRestarts 6 → 9)", "ringmaster-board.service restarted once (NRestarts 0 → 1)"]);
  });

  it("on a Mac, the board agent's runs from launchctl print, its rise logged the same way (T272)", () => {
    write(data("team-status.json"), { people: [] });
    write(dir + "/machine.json", { source: repo });
    const n = (v: string | null) => { write(dir + "/print", v === null ? "" : `gui/501/com.ringmaster.board = {\n\tstate = running\n\truns = ${v}\n}\n`); write(dir + "/launchctl", `#!/bin/sh
[ -s ${dir}/print ] || exit 113
cat ${dir}/print
`); fs.chmodSync(dir + "/launchctl", 0o755); };
    const tick = () => execFileSync("node", [CORE + "/watchdog.mjs"], { env: env({ RINGMASTER_OS: "darwin", RINGMASTER_LAUNCHCTL: dir + "/launchctl", WATCHDOG_SYSTEMCTL: "/nonexistent" }) });
    n("2"); tick();
    // not loaded: not read, so nothing is logged and the baseline stays
    n(null); tick();
    n("4"); tick();
    expect(incidents().map((i: { what: string }) => i.what)).toEqual(["com.ringmaster.board restarted 2 times (runs 2 → 4)"]);
  });

  describe("a member at a permission prompt (HF6)", () => {
    let claude: ReturnType<typeof spawn> | null = null;
    /** A live process named claude in the worktree, as the member's session (its /proc comm is "claude"). */
    function session(t: string) {
      fs.copyFileSync(execFileSync("sh", ["-c", "command -v sleep"], { encoding: "utf8" }).trim(), dir + "/claude");
      fs.chmodSync(dir + "/claude", 0o755);
      claude = spawn(dir + "/claude", ["60"], { cwd: t, stdio: "ignore" });
      return claude.pid!;
    }
    afterEach(() => { claude?.kill(); claude = null; });
    const tick = (extra: Record<string, string> = {}) => { execFileSync("node", [CORE + "/watchdog.mjs"], { env: env(extra) }); return read(data("watch.json")); };

    it("names the command from its board item", async () => {
      const t = tree("eng1", 40);
      write(data("team-status.json"), { people: [{ who: "eng1", tree: t, now: "a task" }] });
      const pid = session(t);
      const ask = { id: `P-eng1-${process.pid}`, title: "eng1 asks: git push", what: "w", commands: ["git push origin feature/x"], options: ["Allow", "Deny"], member: "eng1", auto: "permission" };
      write(data("decisions.json"), { decide: [], look: [], run: [ask] });
      await new Promise(r => setTimeout(r, 100));
      const w = tick();
      expect(pid).toBeGreaterThan(0);
      expect(w.people.eng1.state).toBe("at a prompt");
      expect(w.runs[0].title).toBe("eng1 waiting for permission: git push origin feature/x");
      expect(w.runs[0].what).toContain(`to run: git push origin feature/x (Allow or Deny it on the board, ${ask.id}, or in its window)`);
      expect(read(data("decisions.json")).run).toEqual([ask]); // its hook (here, this test) is alive: it stays
    });

    it("a hidden member (T289): its Claude in a tmux session, no window, at a prompt raises the same item, pointing at Watch", async () => {
      const t = tree("eng1", 40);
      write(data("team-status.json"), { people: [{ who: "eng1", tree: t, now: "a task" }] });
      fs.copyFileSync(execFileSync("sh", ["-c", "command -v sleep"], { encoding: "utf8" }).trim(), dir + "/claude");
      fs.chmodSync(dir + "/claude", 0o755);
      const server = "ringmaster-hf6-" + path.basename(dir).replace(/[^A-Za-z0-9]/g, "").slice(-8);
      const tmux = (...a: string[]) => spawnSync("tmux", ["-L", server, ...a], { encoding: "utf8" });
      try {
        // as open-window --tmux starts it: a detached session whose pane runs the member's Claude in its worktree
        expect(tmux("new-session", "-d", "-s", "proj-eng1", "-c", t, "--", dir + "/claude", "60").status).toBe(0);
        const pid = Number(tmux("list-panes", "-t", "=proj-eng1", "-F", "#{pane_pid}").stdout.trim());
        // the pane forks, then execs the command
        for (let i = 0; i < 100 && fs.readFileSync(`/proc/${pid}/comm`, "utf8").trim() !== "claude"; i++) await new Promise(r => setTimeout(r, 20));
        expect(fs.readFileSync(`/proc/${pid}/comm`, "utf8").trim()).toBe("claude");
        write(state + "/sessions.json", { members: [{ name: "eng1", unit: "u", tree: t, branch: "feature/x", started: new Date().toISOString(), tmux: { server, session: "proj-eng1" } }] });
        write(dir + "/machine.json", { promptStates: dir + "/states" });
        write(dir + "/states/claude-s1.json", { id: "s1", cwd: t, pid, state: "waiting" });
        const ask = { id: `P-eng1-${process.pid}`, title: "eng1 asks: git push", what: "w", commands: ["git push origin feature/x"], options: ["Allow", "Deny"], member: "eng1", auto: "permission" };
        write(data("decisions.json"), { decide: [], look: [], run: [ask] });
        await new Promise(r => setTimeout(r, 100));
        const w = tick({ RINGMASTER_CLAUDE_PROJECTS: dir + "/cp" });
        expect(w.people.eng1).toMatchObject({ state: "at a prompt", alive: true });
        expect(w.runs[0].title).toBe("eng1 waiting for permission: git push origin feature/x");
        expect(w.runs[0].what).toContain(`(Allow or Deny it on the board, ${ask.id}, or in its tmux session)`);
        expect(w.runs[0].what).toContain(`It runs hidden: Watch on its card, or tmux -L ${server} attach -t proj-eng1.`);
        expect(read(data("decisions.json")).run).toEqual([ask]);
        // with no board item, the hook's waiting state alone; nothing to name, it points at Watch
        write(data("decisions.json"), { decide: [], look: [], run: [] });
        const w2 = tick({ RINGMASTER_CLAUDE_PROJECTS: dir + "/cp" });
        expect(w2.people.eng1.state).toBe("at a prompt");
        expect(w2.runs[0].title).toBe("eng1 waiting for permission: Watch it on the board");
      } finally {
        tmux("kill-server");
        fs.rmSync(`/tmp/tmux-${process.getuid!()}/${server}`, { force: true });
      }
    });

    it("else the call its transcript has no result for, from the desktop's prompt states", async () => {
      const t = tree("eng1", 40);
      write(data("team-status.json"), { people: [{ who: "eng1", tree: t, now: "a task" }] });
      const pid = session(t);
      write(dir + "/machine.json", { promptStates: dir + "/states" });
      write(dir + "/states/claude-s1.json", { id: "s1", cwd: t, pid, state: "waiting" });
      const use = (id: string, command: string) => JSON.stringify({ message: { content: [{ type: "tool_use", id, name: "Bash", input: { command } }] } });
      write(`${dir}/cp/${t.replace(/[^A-Za-z0-9]/g, "-")}/s1.jsonl`, [use("a", "ls"), JSON.stringify({ message: { content: [{ type: "tool_result", tool_use_id: "a" }] } }), use("b", "rm -rf node_modules")].join("\n") + "\n");
      await new Promise(r => setTimeout(r, 100));
      expect(tick({ RINGMASTER_CLAUDE_PROJECTS: dir + "/cp" }).runs[0].title).toBe("eng1 waiting for permission: rm -rf node_modules");
      // with nothing to name, it still says where to look
      fs.rmSync(dir + "/cp", { recursive: true });
      expect(tick({ RINGMASTER_CLAUDE_PROJECTS: dir + "/cp" }).runs[0].title).toBe("eng1 waiting for permission: check its window");
    });

    it("takes down a permission item whose hook is gone", () => {
      write(data("decisions.json"), { decide: [], look: [], run: [{ id: "P-eng1-999999999", what: "w", commands: ["x"], member: "eng1", auto: "permission" }, { id: "R1", what: "w", commands: ["y"] }] });
      write(data("decisions-answers.json"), { "P-eng1-999999999": "Allow" });
      tick();
      expect(read(data("decisions.json")).run.map((r: { id: string }) => r.id)).toEqual(["R1"]);
      expect(read(data("decisions-answers.json"))).toEqual({});
    });

    it("raises no silence alarm for a member the PM parked, and says so on its entry (T101)", async () => {
      const t = tree("eng3", 40);
      write(data("team-status.json"), { updated: new Date().toISOString(), people: [{ who: "eng3", tree: t, now: "T50: the restart" }], done: [] });
      session(t);
      await new Promise(r => setTimeout(r, 100));
      expect(tick().runs.map((r: { id: string }) => r.id)).toEqual(["W-eng3"]);
      const out = execFileSync("bash", [BIN, "status", "--park", "eng3", "held until T50 merges"], { env: env(PM), encoding: "utf8" });
      expect(out).toContain("eng3 parked: held until T50 merges");
      expect(read(data("team-status.json")).people[0].park).toBe("held until T50 merges");
      const w = tick();
      expect(w.runs).toEqual([]);
      expect(w.people.eng3).toMatchObject({ state: "parked", parked: "held until T50 merges" });
      // a new now unparks it; so does "" (the alarm is back)
      execFileSync("bash", [BIN, "status", "--park", "eng3", ""], { env: env(PM) });
      expect(read(data("team-status.json")).people[0].park).toBeUndefined();
      expect(tick().runs.map((r: { id: string }) => r.id)).toEqual(["W-eng3"]);
      execFileSync("bash", [BIN, "status", "--park", "eng3", "waiting on the PC"], { env: env(PM) });
      execFileSync("bash", [BIN, "status", JSON.stringify({ eng3: "T51: next thing" })], { env: env(PM) });
      expect(read(data("team-status.json")).people[0].park).toBeUndefined();
      // parked, but its Claude exited: that alarm still goes up
      claude?.kill(); claude = null;
      execFileSync("bash", [BIN, "status", "--park", "eng3", "held"], { env: env(PM) });
      await new Promise(r => setTimeout(r, 100));
      expect(tick().runs.map((r: { title: string }) => r.title)).toEqual([expect.stringMatching(/^eng3 silent \d+ min/)]);
    });

    it("keeps a Not now on a member's silence alarm while its minutes change, until the alarm clears (T101)", async () => {
      const t = tree("eng5", 40);
      write(data("team-status.json"), { updated: new Date().toISOString(), people: [{ who: "eng5", tree: t, now: "a task" }], done: [] });
      session(t);
      await new Promise(r => setTimeout(r, 100));
      const first = tick().runs[0];
      expect(first.title).toMatch(/^eng5 silent 40 min/);
      // the board's Not now: the key it stores (core/board/actions.mjs dismiss)
      const { runKey } = await import(CORE + "/queue-lib.mjs");
      write(data("watch-dismissed.json"), [runKey(first)]);
      expect(tick().runs).toEqual([]);
      // ten minutes on, a new minute count: still hidden
      const later = new Date(Date.now() - 50 * 60000).toISOString();
      execFileSync("git", ["-C", t, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "--amend", "-m", "x"], { env: { ...process.env, GIT_AUTHOR_DATE: later, GIT_COMMITTER_DATE: later } });
      expect(tick().runs).toEqual([]);
      expect(read(data("watch-dismissed.json"))).toHaveLength(1);
      // the member moves: the alarm clears and the dismissal is forgotten, so the next spell shows
      execFileSync("git", ["-C", t, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "y"]);
      expect(tick().runs).toEqual([]);
      expect(read(data("watch-dismissed.json"))).toEqual([]);
      // other alarms keep their title as the key (the PC-down item's "since HH:MM" is a new spell)
      expect(runKey({ id: "R-pc-down", title: "PC unreachable since 10:30" }).title).toBe("PC unreachable since 10:30");
    });
  });

  it("never calls a member silent whose latest inbox line is done: it's waiting on review (D315)", () => {
    config({ busyFiles: dir + "/locks/heavy*.who" });
    write(data("team-status.json"), { people: [
      { who: "eng1", tree: tree("eng1", 30), now: "B8: the shortcuts sheet" },
      { who: "eng2", tree: tree("eng2", 30), now: "B9: the export" },
    ] });
    fs.mkdirSync(data("inbox"), { recursive: true });
    const line = (kind: string, text: string) => JSON.stringify({ at: new Date(Date.now() - 30 * 60000).toISOString(), kind, text }) + "\n";
    fs.writeFileSync(data("inbox/eng1.jsonl"), line("progress", "B8 step 3") + line("done", "B8: the shortcuts sheet; checks green"));
    fs.writeFileSync(data("inbox/eng2.jsonl"), line("done", "B7: earlier work") + line("progress", "B9 step 1"));
    const w = watch();
    expect(w.runs.map((r: { id: string }) => r.id)).toEqual(["W-eng2"]);
    expect(w.people.eng1.state).toBe("done");
  });

  it("reads a member's own last report, past the PM's answers and the harness's lines: done then an answer stays done (T166)", () => {
    const names = ["eng4", "eng5", "eng6", "eng7", "eng8", "eng9"];
    write(data("team-status.json"), { people: names.map(n => ({ who: n, tree: tree(n, 32), now: `T9: ${n}'s card` })) });
    fs.mkdirSync(data("inbox"), { recursive: true });
    const line = (kind: string, text: string, extra: object = {}) => JSON.stringify({ at: new Date(Date.now() - 30 * 60000).toISOString(), kind, text, ...extra }) + "\n";
    const done = line("progress", "T9 step 3") + line("done", "T9 landed");
    // the PM answered after the done (ringmaster reply), its Claude gone: done, not silent
    fs.writeFileSync(data("inbox/eng4.jsonl"), done + line("answer", "thanks, merging"));
    // a harness line under its card after the done (the idle rule's flag): still done
    fs.writeFileSync(data("inbox/eng5.jsonl"), done + line("progress", "harness: reported done and idle 30 min, but 1 uncommitted file in its worktree: left open"));
    // sent back (ringmaster reply --back), or the rebase notice: Building until its next done
    fs.writeFileSync(data("inbox/eng6.jsonl"), done + line("answer", "fix the rim", { back: true }));
    fs.writeFileSync(data("inbox/eng7.jsonl"), done + line("answer", "main moved: rebase", { back: true, notice: "rebase" }));
    // it went on after its done
    fs.writeFileSync(data("inbox/eng8.jsonl"), done + line("progress", "T9 step 4"));
    // the rebase notice answered with its own rebased, then its Claude exited: done, as the board and checkin read it
    fs.writeFileSync(data("inbox/eng9.jsonl"), done + line("answer", "main moved: rebase", { back: true, notice: "rebase" }) + line("rebased", "T9 rebased onto main, checks green"));
    const w = watch();
    expect(w.people.eng4.state).toBe("done");
    expect(w.people.eng5.state).toBe("done");
    expect(w.people.eng9.state).toBe("done");
    expect(w.runs.map((r: { id: string }) => r.id)).toEqual(["W-eng6", "W-eng7", "W-eng8"]);
  });

  it("suggests resuming a stopped member's own conversation, by its recorded task, and only on its branch (MP1)", () => {
    write(data("team-status.json"), { people: [{ who: "eng1", tree: tree("eng1", 40), now: "a task" }] });
    const last = (branch: string) => write(state + "/sessions.json", { members: [], last: { eng1: { session: "s-1", branch, task: "tasks/T9-x.md", at: 1 } } });
    last("work");
    expect(watch().runs[0].commands).toEqual(["CONTINUE=1 ringmaster team eng1 work tasks/T9-x.md"]);
    last("feature/older");
    fs.rmSync(data("watch.json"));
    expect(watch().runs[0].commands).toEqual([]);
  });

  it("adds the run items the project's own watches print, and skips a failing or garbled one", () => {
    write(path.join(repo, "watch/pc.mjs"), `if (process.env.RINGMASTER_STATE !== ${JSON.stringify(state)}) process.exit(3);
console.log(JSON.stringify({ id: "R-pc-down", title: "PC set up but unreachable since 10:30; jobs running on the laptop", what: "w" }));
console.log("not json");
console.log(JSON.stringify({ title: "no id" }));`);
    write(path.join(repo, "watch/broken.mjs"), "process.exit(1)");
    config({ extraWatch: ["watch/pc.mjs", "watch/broken.mjs"] });
    const r = spawnSync("node", [CORE + "/watchdog.mjs"], { env: env(), encoding: "utf8" });
    expect(r.status).toBe(0);
    expect(r.stderr).toContain("watch/broken.mjs failed");
    expect(r.stderr).toContain("isn't a run item: not json");
    expect(read(data("watch.json")).runs).toEqual([{ id: "R-pc-down", title: "PC set up but unreachable since 10:30; jobs running on the laptop", what: "w", commands: [], auto: "watchdog" }]);
  });

  it("keeps the PC-down item while the PC is down, once; a \"Not now\" hides it for that spell; the next spell shows again", () => {
    // ssh stubbed: the host resolves; it answers only while dir/pc-up exists
    write(dir + "/ssh", `#!/usr/bin/env bash
for a; do [ "$a" = -G ] && { echo "hostname 10.9.9.9"; exit 0; }; done
[ -e ${JSON.stringify(dir + "/pc-up")} ] && { echo '{}'; exit 0; }
exit 255
`);
    fs.chmodSync(dir + "/ssh", 0o755);
    const tick = () => { execFileSync("node", [CORE + "/watchdog.mjs"], { env: env({ HEAVY_SSH: dir + "/ssh", RINGMASTER_PC: "pc-host" }) }); return read(data("watch.json")).runs.map((r: { title: string }) => r.title); };
    const spell = (since: string) => { write(state + "/pc-down.json", { since }); return `PC set up but unreachable since ${new Date(since).toTimeString().slice(0, 5)}; jobs running on the laptop`; };
    // a project's own watch printing the same item (another project's) doesn't show it twice
    write(path.join(repo, "watch/pc.mjs"), `import fs from "node:fs";
if (fs.existsSync(process.env.RINGMASTER_STATE + "/pc-down.json")) console.log(JSON.stringify({ id: "PC-down", title: "theirs" }));`);
    config({ extraWatch: ["watch/pc.mjs"] });

    expect(tick()).toEqual([]);
    const first = spell("2026-11-23T09:12:00");
    expect(tick()).toEqual([first]);
    expect(tick()).toEqual([first]);
    // the designer answered it "Not now" on the board (core/board/actions.mjs): hidden while the PC stays down
    write(data("watch-dismissed.json"), [{ id: "PC-down", title: first }]);
    expect(tick()).toEqual([]);
    expect(tick()).toEqual([]);
    expect(read(data("watch-dismissed.json"))).toEqual([{ id: "PC-down", title: first }]);
    // the PC answers: the watchdog's look clears the down file, and the dismissal is forgotten
    write(dir + "/pc-up", "");
    expect(tick()).toEqual([]);
    expect(fs.existsSync(state + "/pc-down.json")).toBe(false);
    expect(read(data("watch-dismissed.json"))).toEqual([]);
    // down again (heavy found it so): shown again
    fs.rmSync(dir + "/pc-up");
    const second = spell("2026-11-23T14:40:00");
    expect(tick()).toEqual([second]);
  });

  describe("a member waiting on its heavy job (T96)", () => {
    let claude: ReturnType<typeof spawn> | null = null;
    afterEach(() => { claude?.kill(); claude = null; });
    /** eng1, silent 40 minutes, its Claude alive (a process named claude in its worktree). */
    async function member() {
      const t = tree("eng1", 40);
      write(data("team-status.json"), { people: [{ who: "eng1", tree: t, now: "T96: a task" }] });
      fs.copyFileSync(execFileSync("sh", ["-c", "command -v sleep"], { encoding: "utf8" }).trim(), dir + "/claude");
      fs.chmodSync(dir + "/claude", 0o755);
      claude = spawn(dir + "/claude", ["60"], { cwd: t, stdio: "ignore" });
      await new Promise(r => setTimeout(r, 100));
      return t;
    }
    /** A heavy job's card, as `ringmaster heavy` writes it; this test's pid stands for the live job. */
    const card = (fields: Record<string, unknown>, mins = 1, pid = process.pid) =>
      write(`${dir}/locks/heavy-jobs/${pid}.json`, { label: "t96-suite", kind: "suite", machine: "pc", state: "running", since: new Date(Date.now() - mins * 60000).toISOString(), ...fields });
    const tick = () => { execFileSync("node", [CORE + "/watchdog.mjs"], { env: env({ HEAVY_LOCK_DIR: dir + "/locks" }) }); return read(data("watch.json")); };

    it("isn't silent while its job waits for a slot, or runs; is once there's none", async () => {
      const t = await member();
      card({ tree: t, state: "waiting" }, 20);
      let w = tick();
      expect(w.runs).toEqual([]);
      expect(w.people.eng1).toMatchObject({ busy: true, job: "waiting for the PC" });
      // started in a folder below the worktree, running on the PC
      card({ tree: t + "/board", state: "running" }, 20);
      w = tick();
      expect(w.runs).toEqual([]);
      expect(w.people.eng1).toMatchObject({ busy: true, job: "tests running on the PC" });
      card({ tree: t, state: "running", machine: "laptop", kind: "build" });
      expect(tick().people.eng1.job).toBe("build running on the laptop");
      // the job ended (its card gone), or its process died (the card is dropped): silent at 15 minutes again
      fs.rmSync(`${dir}/locks/heavy-jobs/${process.pid}.json`);
      card({ tree: t }, 1, 999999999);
      w = tick();
      expect(w.runs.map((r: { title: string }) => r.title)).toEqual(["eng1 silent 40 min: check its window"]);
      expect(w.people.eng1.busy).toBeUndefined();
      expect(fs.readdirSync(dir + "/locks/heavy-jobs")).toEqual([]);
    });

    it("someone else's job doesn't cover it", async () => {
      await member();
      card({ tree: dir + "/eng10" });
      expect(tick().runs.map((r: { id: string }) => r.id)).toEqual(["W-eng1"]);
    });

    it("alarms again once its job has run (or waited) past an hour, naming the job", async () => {
      const t = await member();
      card({ tree: t }, 70);
      let w = tick();
      expect(w.runs.map((r: { title: string }) => r.title)).toEqual(["eng1 silent 40 min: its job t96-suite has been running 70 min"]);
      expect(w.runs[0].what).toContain(`its suite job t96-suite has been running 70 minutes, past the hour a job normally takes: it may be hung (ringmaster heavy, pid ${process.pid})`);
      expect(w.people.eng1.busy).toBeUndefined();
      card({ tree: t, state: "waiting" }, 61);
      w = tick();
      expect(w.runs[0].title).toBe("eng1 silent 40 min: its job t96-suite has been waiting 61 min");
    });

    it("a job that lost the PC (T284) covers nothing: its words and lost on the entry, the alarm naming it; dropped after 12 h", async () => {
      const t = await member();
      // its pid is gone, as a lost job's always is
      card({ tree: t, state: "lost", lost: "lost the PC after 41 min" }, 5, 999999999);
      let w = tick();
      expect(w.people.eng1).toMatchObject({ job: "lost the PC after 41 min", lost: true });
      expect(w.people.eng1.busy).toBeUndefined();
      expect(w.runs.map((r: { title: string }) => r.title)).toEqual(["eng1 silent 40 min: its job t96-suite lost the PC after 41 min"]);
      expect(w.runs[0].what).toContain("its suite job t96-suite lost the PC after 41 min (ringmaster heavy exited 76): check the PC answers, then run it again");
      expect(fs.readdirSync(dir + "/locks/heavy-jobs")).toEqual(["999999999.json"]);
      card({ tree: t, state: "lost", lost: "lost the PC after 41 min" }, 13 * 60, 999999999);
      w = tick();
      expect(w.people.eng1.job).toBeUndefined();
      expect(fs.readdirSync(dir + "/locks/heavy-jobs")).toEqual([]);
    });

    it("never hides a closed window", () => {
      const t = tree("eng1", 40);
      write(data("team-status.json"), { people: [{ who: "eng1", tree: t, now: "T96: a task" }] });
      card({ tree: t });
      const w = tick();
      expect(w.runs[0].what).toContain("isn't running");
      expect(w.runs[0].title).toBe("eng1 silent 40 min: check its window");
    });
  });

  it("ringmaster watchdog --dry --project looks at a project it isn't registered for and writes nothing", () => {
    config({ extraWatch: ["watch/x.mjs"] });
    write(path.join(repo, "watch/x.mjs"), "require('fs').writeFileSync('ran', '1')");
    write(data("team-status.json"), { people: [{ who: "eng1", tree: tree("eng1", 40), now: "x" }] });
    const r = spawnSync(BIN, ["watchdog", "--dry", "--project", repo], { env: env({ RINGMASTER_PROJECT: "" }), encoding: "utf8" });
    expect(r.status).toBe(0);
    expect(JSON.parse(r.stdout).runs.map((x: { id: string }) => x.id)).toEqual(["W-eng1"]);
    expect(r.stderr).toContain("not running the project's own watches (watch/x.mjs)");
    expect(fs.existsSync(data("watch.json"))).toBe(false);
    expect(fs.existsSync(path.join(repo, "ran"))).toBe(false);
    // a config from elsewhere (the project has none yet): its data folder and rules are used
    fs.rmSync(path.join(repo, ".ringmaster/config.json"));
    write(dir + "/other-config.json", { name: "proj", dataDir: "elsewhere" });
    write(path.join(repo, "elsewhere/team-status.json"), { people: [{ who: "eng2", tree: tree("eng2", 40), now: "y" }] });
    const r2 = spawnSync(BIN, ["watchdog", "--dry", "--project", repo, "--config", dir + "/other-config.json"], { env: env({ RINGMASTER_PROJECT: "" }), encoding: "utf8" });
    expect(JSON.parse(r2.stdout).runs.map((x: { id: string }) => x.id)).toEqual(["W-eng2"]);
  });

  it("ringmaster watchdog looks at every registered project", () => {
    write(dir + "/machine.json", { projects: [repo, dir + "/gone"] });
    write(data("team-status.json"), { people: [{ who: "eng1", tree: tree("eng1", 40), now: "x" }] });
    execFileSync(BIN, ["watchdog"], { env: env({ RINGMASTER_PROJECT: "" }), encoding: "utf8" });
    expect(read(data("watch.json")).runs.map((r: { id: string }) => r.id)).toEqual(["W-eng1"]);
  });
});

describe("look gate", () => {
  const looks = (...a: string[]) => execFileSync("node", [CORE + "/looks.mjs", ...a], { env: env(), encoding: "utf8", stdio: "pipe" });
  const tryAdd = (look: object) => { try { looks("add", JSON.stringify(look)); return ""; } catch (e) { return String((e as { stderr: string }).stderr); } };
  beforeEach(() => {
    git("init", "-q", "-b", "feat/x");
    git("commit", "-q", "--allow-empty", "-m", "x", "--date", new Date(Date.now() - 60000).toISOString());
    write(path.join(repo, "shots/a.png"), "pixels a");
    write(path.join(repo, "ref/target.png"), "the reference");
  });
  const look = { id: "L1", what: "w", link: "http://localhost:5173", branch: "feat/x", kind: "feature", screenshot: "shots/a.png", target: "ref/target.png" };

  it("adds a checked look, stamped with its branch head", () => {
    expect(tryAdd({ ...look, target: undefined })).toContain("no target");
    expect(tryAdd(look)).toBe("");
    const added = read(data("decisions.json")).look[0];
    expect(git("rev-parse", "HEAD").startsWith(added.verifiedAt)).toBe(true);
    expect(guard({})).toBe("");
  });

  it("adds a visual decision's look `for` a decide on the queue; refuses one for a decide that isn't, or a second look for it (T36)", () => {
    write(data("decisions.json"), { decide: [{ id: "D288", q: "Which header?" }], look: [], run: [] });
    expect(tryAdd({ ...look, for: "D9" })).toContain("L1 is for D9, which isn't a decide on the queue");
    expect(tryAdd({ ...look, for: "" })).toContain("isn't a decide on the queue");
    expect(read(data("decisions.json")).look).toEqual([]);
    expect(tryAdd({ ...look, for: "D288" })).toBe("");
    expect(read(data("decisions.json")).look[0]).toMatchObject({ id: "L1", for: "D288" });
    write(path.join(repo, "shots/b.png"), "pixels b");
    expect(tryAdd({ ...look, id: "L2", screenshot: "shots/b.png", for: "D288" })).toContain("L1 is already the look for D288");
  });

  it("refuses a reused screenshot, and blocks the PM once the branch moves on", () => {
    expect(tryAdd(look)).toBe("");
    expect(tryAdd({ ...look, id: "L2" })).toContain("used by another look");
    write(path.join(repo, "shots/b.png"), "pixels a");
    expect(tryAdd({ ...look, id: "L2", screenshot: "shots/b.png" })).toContain("already used by L1");
    git("commit", "-q", "--allow-empty", "-m", "y", "--date", new Date(Date.now() + 60000).toISOString());
    expect(guard({})).toContain("L1 (stale");
    expect(JSON.parse(looks("check")).bad.L1).toContain("stale");
  });
});

describe("look gate: --relook (T152)", () => {
  const looks = (...a: string[]) => execFileSync("node", [CORE + "/looks.mjs", ...a], { env: env(), encoding: "utf8", stdio: "pipe" });
  const tryAdd = (look: object, ...a: string[]) => { try { return { ok: true, out: looks("add", JSON.stringify(look), ...a) }; } catch (e) { return { ok: false, out: String((e as { stderr: string }).stderr) }; } };
  const t0 = Math.floor(Date.now() / 1000) - 3600;
  /** A commit dated `at` seconds after t0 (author and committer), writing each file given. */
  const commit = (at: number, msg: string, files: Record<string, string> = {}, ...extra: string[]) => {
    for (const [f, v] of Object.entries(files)) write(path.join(repo, f), v);
    git("add", "-A");
    execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", msg, ...extra], { stdio: "pipe", env: { ...process.env, GIT_AUTHOR_DATE: `@${t0 + at}`, GIT_COMMITTER_DATE: `@${t0 + at}` } });
    return git("rev-parse", "--short=7", "HEAD").trim();
  };
  /** A screenshot taken `at` seconds after t0. */
  const shoot = (f: string, pixels: string, at: number) => { write(path.join(repo, f), pixels); fs.utimesSync(path.join(repo, f), t0 + at, t0 + at); };
  const look = { id: "L-T150", what: "w", branch: "feat/x", kind: "feature", screenshot: "shots/a.png", target: "ref/target.png" };
  beforeEach(() => {
    git("init", "-q", "-b", "main");
    commit(0, "base", { "board/src/App.tsx": "v1", "core/x.mjs": "// x", "ref/target.png": "the reference", ".gitignore": "shots/\n" });
    git("checkout", "-q", "-b", "feat/x");
    commit(10, "T150 step 1: the burst", { "board/src/Burst.tsx": "rays" });
  });

  it("a capture older than a comment-only commit passes, naming the commit; without --relook it's refused as before", () => {
    shoot("shots/a.png", "pixels a", 20);
    const fix = commit(30, "T150 review: comments", { "core/x.mjs": "// x, said better" });
    expect(tryAdd(look).out).toContain("screenshot is older than feat/x's head commit");
    const r = tryAdd(look, "--relook", "L-T150");
    expect(r.ok).toBe(true);
    expect(r.out).toContain(`${fix} T150 review: comments (nothing rendered)`);
    expect(read(data("decisions.json")).look[0].relook).toMatchObject({ of: "L-T150" });
    expect(JSON.parse(looks("check"))).toEqual({ ok: ["L-T150"], bad: {} });
  });

  it("refuses when a commit since the capture touches board/, naming the commit and the file", () => {
    shoot("shots/a.png", "pixels a", 20);
    const fix = commit(30, "T150 review: thinner rays", { "board/src/Burst.tsx": "thinner rays" });
    const r = tryAdd(look, "--relook", "L-T150");
    expect(r.ok).toBe(false);
    expect(r.out).toContain(`re-look of L-T150: ${fix} (T150 review: thinner rays) touches board/src/Burst.tsx, after the screenshot`);
    expect(read(data("decisions.json")).look).toEqual([]);
  });

  it("after a rebase with nothing rendered new, a look reuses the earlier look's screenshot; a board/ change on main brought in refuses", () => {
    shoot("shots/a.png", "pixels a", 20);
    expect(tryAdd({ ...look, id: "L-T134" }).ok).toBe(true);
    // main moves on with a core-only commit; the branch is rebased onto it (same patch, new commits)
    git("checkout", "-q", "main");
    const onMain = commit(40, "T999: core only", { "core/y.mjs": "// y" });
    git("checkout", "-q", "feat/x");
    execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", "rebase", "-q", "main"], { stdio: "pipe", env: { ...process.env, GIT_COMMITTER_DATE: `@${t0 + 50}` } });
    write(data("decisions.json"), { decide: [], look: [], run: [] }); // L-T134 answered
    const again = { ...look, id: "L-T134b" };
    expect(tryAdd(again).out).toContain("screenshot is older than feat/x's head commit");
    const r = tryAdd(again, "--relook", "L-T134");
    expect(r.ok).toBe(true);
    expect(r.out).toContain(`${onMain} T999: core only (nothing rendered)`);
    expect(r.out).not.toContain("T150 step 1");
    // once more after main brings in a board/ change: refused, naming it
    write(data("decisions.json"), { decide: [], look: [], run: [] });
    git("checkout", "-q", "main");
    const board = commit(60, "T998: a board change", { "board/src/App.tsx": "v2" });
    git("checkout", "-q", "feat/x");
    execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", "rebase", "-q", "main"], { stdio: "pipe", env: { ...process.env, GIT_COMMITTER_DATE: `@${t0 + 70}` } });
    const r2 = tryAdd({ ...look, id: "L-T134c" }, "--relook", "L-T134");
    expect(r2.ok).toBe(false);
    expect(r2.out).toContain(`${board} (T998: a board change) touches board/src/App.tsx`);
  });

  it("refuses --relook of a look with no recorded head, saying so", () => {
    shoot("shots/a.png", "pixels a", 20);
    commit(30, "comments", { "core/x.mjs": "// z" });
    expect(tryAdd({ ...look, id: "L2" }, "--relook", "L-old").out).toContain("no record of L-old's verified head");
  });
});

describe("decisions ledger", () => {
  const run = (script: string, ...a: string[]) => {
    try { return { out: execFileSync("node", [CORE + "/" + script, ...a], { env: env(PM), encoding: "utf8", stdio: "pipe" }), code: 0 }; }
    catch (e) { const x = e as { stdout: string; stderr: string; status: number }; return { out: x.stdout + x.stderr, code: x.status }; }
  };
  const ledger = () => fs.readFileSync(data("decided.md"), "utf8");

  it("records an answer in the designer's words under its feature, and clears it", () => {
    write(data("decisions.json"), { decide: [{ id: "D1", feature: "Mixer", title: "Mixer glass: frosted or clear?", q: "q" }], look: [], run: [] });
    write(data("decisions-answers.json"), { D1: "clear, with a faint rim" });
    const r = run("answer.mjs", "D1");
    expect(r.code).toBe(0);
    expect(r.out).toContain("recorded in .ringmaster/decided.md");
    expect(ledger()).toMatch(/## Mixer\n- D1 · \d{4}-\d\d-\d\d · Mixer glass: frosted or clear\? — clear, with a faint rim/);
    expect(read(data("decisions.json")).decide).toEqual([]);
    expect(read(data("decisions-answers.json"))).toEqual({});
  });

  it("keeps the item's rec on its line, with how the answer stood to it", () => {
    write(data("decisions.json"), { decide: [
      { id: "D1", feature: "Mixer", title: "Merge T40?", q: "q", rec: "Merge: it's reviewed", options: ["Merge", "Hold"] },
      { id: "D2", feature: "Mixer", title: "Merge T41?", q: "q", rec: "Merge", options: ["Merge", "Hold"] },
      { id: "D3", feature: "Mixer", title: "Name it?", q: "q" },
    ], look: [], run: [] });
    run("answer.mjs", "D1", "Merge: and tag it");
    run("answer.mjs", "D2", "Hold");
    run("answer.mjs", "D3", "Bench");
    expect(ledger()).toContain("— Merge: and tag it [rec: Merge: it's reviewed · with]\n");
    expect(ledger()).toContain("— Hold [rec: Merge · against]\n");
    expect(ledger()).toMatch(/Name it\? — Bench\n/);
  });

  it("keeps a decide item's link, warns when one naming a look has none, and refuses a link that isn't one", () => {
    const base = { feature: "Bench", q: "Which background, as in L211?", newBecause: "new screen" };
    const bare = run("ask.mjs", JSON.stringify({ ...base, id: "D5", title: "Bench background" }));
    expect(bare.code).toBe(0);
    expect(bare.out).toContain('D5 names L211 but has no "link"');
    const linked = run("ask.mjs", JSON.stringify({ ...base, id: "D6", title: "Bench background again", link: "http://localhost:5173/?scenario=bench" }));
    expect(linked.out).not.toContain("Warning");
    expect(read(data("decisions.json")).decide.map((d: { id: string; link?: string }) => [d.id, d.link])).toEqual([["D5", undefined], ["D6", "http://localhost:5173/?scenario=bench"]]);
    expect(run("ask.mjs", JSON.stringify({ ...base, id: "D7", title: "x", link: "the bench page" })).code).toBe(1);
    expect(run("ask.mjs", JSON.stringify({ id: "D8", feature: "Bench", title: "Name it?", q: "Name the bench?", newBecause: "new" })).out).not.toContain("Warning");
  });

  it("won't add a question without saying why it isn't settled, and marks what it supersedes", () => {
    write(data("decisions.json"), { decide: [{ id: "D1", feature: "Mixer", title: "Mixer glass: frosted or clear?", q: "q" }], look: [], run: [] });
    run("answer.mjs", "D1", "clear");
    const ask = { id: "D2", feature: "Mixer", title: "Should the mixer glass be frosted?", q: "Frosted mixer glass?" };
    const refused = run("ask.mjs", JSON.stringify(ask));
    expect(refused.code).toBe(1);
    expect(refused.out).toContain("D1");
    expect(run("ask.mjs", JSON.stringify({ ...ask, supersedes: "D1" })).code).toBe(0);
    run("answer.mjs", "D2", "frosted after all");
    expect(ledger()).toContain("— clear (superseded by D2)");
    const ctx = JSON.parse(run("session-context.mjs").out).hookSpecificOutput.additionalContext;
    expect(ctx).toContain("frosted after all");
    expect(ctx).not.toContain("— clear");
  });
});

describe("tool-guard", () => {
  /** Runs the hook; returns the deny reason, or "" if the call goes ahead. */
  // a PC set up (RINGMASTER_PC) and no pc-down.json: the PC is up, unless a test says otherwise (D262)
  const hook = (input: Record<string, unknown>, extra: Record<string, string> = PM) => {
    const out = execFileSync("node", [CORE + "/tool-guard.mjs"], { input: JSON.stringify(input), env: env({ RINGMASTER_PC: "pc", ...extra }), encoding: "utf8" });
    return out ? (JSON.parse(out).hookSpecificOutput.permissionDecisionReason as string) : "";
  };
  const agent = (subagent_type: string, description = "d") => hook({ hook_event_name: "PreToolUse", tool_name: "Agent", tool_input: { subagent_type, description } });
  const bash = (command: string, cwd = "/x") => hook({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command }, cwd }, {});

  it("lets the PM start only read-only sub-agents, two at a time, and logs them for the board", () => {
    expect(agent("general-purpose")).toContain("ringmaster team");
    expect(agent("")).toContain("ringmaster team");
    expect(hook({ tool_name: "Agent", tool_input: { subagent_type: "general-purpose" } }, {})).toBe("");
    expect(agent("Explore", "a")).toBe("");
    expect(agent("Plan", "b")).toBe("");
    expect(agent("Explore", "c")).toContain("at most 2");
    hook({ hook_event_name: "SubagentStop", agent_type: "Explore" });
    expect(agent("Explore", "c")).toBe("");
    const rows = fs.readFileSync(state + "/agents.jsonl", "utf8").trim().split("\n").map(l => JSON.parse(l));
    expect(rows.map(r => r.event + ":" + (r.description ?? r.type))).toEqual(["start:a", "start:b", "end:Explore", "start:c"]);
  });

  it("refuses the PM a brief written by hand; one new-task made stays editable (T101)", () => {
    const tasks = data("tasks");
    const writeTo = (file_path: string, extra: Record<string, string> = PM) => hook({ hook_event_name: "PreToolUse", tool_name: "Write", tool_input: { file_path, content: "x" }, cwd: repo }, extra);
    expect(writeTo(`${tasks}/T200-new-thing.md`)).toContain("ringmaster new-task");
    expect(writeTo(".ringmaster/tasks/CO2a-carve.md")).toContain("ringmaster new-task");
    // new-task made it: editing it is fine
    execFileSync("bash", [BIN, "new-task", "T201", "made", "Made by new-task"], { env: env(PM) });
    expect(writeTo(`${tasks}/T201-made.md`)).toBe("");
    // not a brief: a report, the template, other files; and not the PM
    expect(writeTo(`${tasks}/reports/T200.md`)).toBe("");
    expect(writeTo(`${tasks}/_template.md`)).toBe("");
    expect(writeTo(`${repo}/notes/T200-x.md`)).toBe("");
    expect(writeTo(`${tasks}/T200-new-thing.md`, {})).toBe("");
    // the PM's settings send Write to the guard
    const pre = read(CORE + "/settings/pm-settings.json").hooks.PreToolUse.find((h: any) => JSON.stringify(h).includes("tool-guard.mjs"));
    expect(pre.matcher.split("|")).toContain("Write");
  });

  it("refuses the PM a hand write to team-status.json, naming ringmaster done; reading is fine; done writes a plain string (T101)", () => {
    const pm = (command: string) => hook({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command }, cwd: repo });
    for (const c of [
      `node -e "const f='private/team-status.json';const b=JSON.parse(fs.readFileSync(f));b.done.unshift({at:1,text:'x'});fs.writeFileSync(f,JSON.stringify(b))"`,
      "jq '.done |= [\"x\"] + .' private/team-status.json > /tmp/b && mv /tmp/b private/team-status.json",
      "echo '{}' > .ringmaster/team-status.json",
      "sed -i 's/a/b/' private/team-status.json",
      "jq . x.json | tee private/team-status.json",
    ]) expect(pm(c), c).toContain('ringmaster done --fix|--feature|--breaking "<line>"');
    for (const c of ["cat private/team-status.json", "jq '.done[0]' private/team-status.json", "jq . private/team-status.json > /tmp/board.json", "git add private/team-status.json && git commit -m board", `node -e "console.log(JSON.parse(fs.readFileSync('private/team-status.json')).done[0])"`])
      expect(pm(c), c).toBe("");
    // a member's session isn't held to it
    expect(bash("echo '{}' > .ringmaster/team-status.json")).toBe("");
    execFileSync("bash", [BIN, "done", "--feature", "T101: the PM's slips caught (T101, eng1)"], { env: env(PM) });
    expect(read(data("team-status.json")).done).toEqual(["T101: the PM's slips caught (T101, eng1)"]);
  });

  it("refuses the PM's AskUserQuestion with the ask-on-the-board advice; a member's isn't sent to the guard (T171)", () => {
    const ask = { hook_event_name: "PreToolUse", tool_name: "AskUserQuestion", tool_input: { questions: [{ question: "Deploy which build?", options: [{ label: "v0.16.0" }, { label: "v0.16.1" }] }] } };
    const out = hook(ask);
    expect(out).toContain("ringmaster ask");
    expect(out).toContain("run item");
    expect(out).toContain("isn't watching this window");
    expect(hook(ask, {})).toBe("");
    expect(read(CORE + "/settings/pm-settings.json").hooks.PreToolUse.find((h: any) => JSON.stringify(h).includes("tool-guard.mjs")).matcher.split("|")).toContain("AskUserQuestion");
    // members' guard stays on Bash only (their questions go by report.sh; their permission hook already takes any tool to the board)
    expect(read(CORE + "/settings/team-settings.json").hooks.PreToolUse.find((h: any) => JSON.stringify(h).includes("tool-guard.mjs")).matcher).toBe("Bash");
  });

  it("refuses the PM idle notices", () => {
    expect(hook({ tool_name: "SendMessage", tool_input: { to: "eng1", message: "hi", notify_when_idle: true } })).toContain("notify_when_idle");
    expect(hook({ tool_name: "SendMessage", tool_input: { to: "eng1", message: "hi" } })).toBe("");
  });

  it("refuses whole suites, builds and headless browsers in every project, config or not (D260); every test run too (T298)", () => {
    const deny = (kind: string, cmds: string[]) => {
      for (const c of cmds) {
        const why = bash(c);
        expect(why, c).toContain(`No ${kind} on the laptop while the PC is up`);
        expect(why, c).toMatch(/ringmaster heavy <label> --kind \w+ --on pc <command>/);
      }
    };
    deny("whole-suite test runs", ["pnpm test", "npm test", "yarn test", "npx vitest", "pnpm vitest run", "npm run test", "npx jest", "cd x && CI=1 pnpm test"]);
    deny("builds", ["pnpm build", "npm run build", "yarn build", "pnpm run build", "pnpm -C board build", "cd board && pnpm build", "vite build", "npx vite build --mode demo", "pnpm exec vite build", "tsc -b", "npx tsc --build", "pnpm tsc -b tsconfig.json", "next build", "npx next build"]);
    deny("headless browsers", ["npx playwright test", "pnpm playwright test e2e/a.spec.ts", "playwright screenshot http://x a.png", "node -e \"require('playwright-core').chromium.launch()\"", "chromium --headless --screenshot http://x", "google-chrome-stable --headless=new http://x", "/usr/bin/chromium --headless http://x", "node board/e2e/capture.mjs http://localhost:4791/ out", "cd board && node e2e/interact.mjs http://localhost:4791/", "sh board/e2e/pc.sh out", "ringmaster heavy c --kind capture node board/e2e/capture.mjs u o"]);
    deny("test runs, touched files included,", ["pnpm vitest run --maxWorkers=2 test/harness.test.ts", "pnpm vitest run --maxWorkers=2 test/harness.test.ts -t tool-guard", "npx jest --maxWorkers=2 src/a.test.ts", "pnpm test test/a.test.ts", "node --test scripts/version.test.mjs", "pnpm test:root", "pnpm check:test", "turbo run test", "ringmaster laptop pnpm vitest run test/a.test.ts"]);
    for (const c of ["pnpm install", "pnpm install --frozen-lockfile --silent", "ringmaster laptop tsc --noEmit", "ringmaster laptop pnpm tsc --noEmit -p board", "claude plugin validate doorbell", "node board/e2e/fixture-server.mjs 4791", "grep build package.json", "git log --grep playwright", "chromium --version", "pnpm playwright install chromium", "ringmaster heavy mt1 --kind suite --on pc pnpm test", "ringmaster heavy b --kind build --on pc pnpm build", "ringmaster heavy wb2 --kind capture --on pc --out x sh board/e2e/pc.sh x", "ringmaster heavy d --on pc claude plugin test doorbell"])
      expect(bash(c), c).toBe("");
  });

  it("takes more patterns from the config's wholeSuite.deny, and its allow rules loosen the defaults", () => {
    config({ wholeSuite: { deny: ["\\bnode\\s+\\S*tools/\\S*-view\\.mjs\\b"], allow: ["^cd /tmp/rel\\b"], allowCwd: ["/tmp/rel2"] } });
    expect(bash("node tools/pipe-view.mjs")).toContain("tools/");
    expect(bash("node tools/pipe-view.mjs")).toContain("ringmaster heavy");
    expect(bash("node tools/release.mjs")).toBe("");
    expect(bash("cd /tmp/rel && pnpm build && pnpm test")).toBe("");
    expect(bash("pnpm build", "/tmp/rel2/x")).toBe("");
    expect(bash("pnpm build", "/tmp/rel3")).toContain("No builds");
  });

  it("refuses the PM every test run, every typecheck and a suite through ringmaster heavy, even on the PC (D261)", () => {
    const pm = (command: string) => hook({ tool_name: "Bash", tool_input: { command }, cwd: "/x" });
    for (const c of ["pnpm test", "pnpm test test/a.test.ts", "pnpm vitest run --maxWorkers=2 test/harness.test.ts", "npx jest --maxWorkers=2 src/a.test.ts", "pnpm run test:doorbell", "tsc --noEmit", "pnpm tsc --noEmit -p board", "pnpm typecheck", "cd ../ringmaster-team/eng1 && npx tsc --noEmit", "ringmaster heavy mt1 --kind suite --on pc pnpm test", "ringmaster heavy x --on pc pnpm vitest run test/a.test.ts", "bin/ringmaster heavy x --on pc --kind suite sh run.sh"])
      expect(pm(c), c).toContain("the member runs it on the PC and reports (D261)");
    for (const c of ["git diff main..feature/x", "pnpm install", "ringmaster heavy b --kind build --on pc pnpm build", "ringmaster heavy wb2 --kind capture --on pc --out x sh board/e2e/pc.sh x", "grep vitest package.json"])
      expect(pm(c), c).toBe("");
    // no release exception: the config's allow and allowCwd don't loosen it for the PM, only for members
    config({ wholeSuite: { scripts: ["test:all"], wrappers: { "heavy.sh": { args: 1, flags: ["--kind", "--on", "--out"] } }, allow: ["scripts/heavy\\.sh\\s+[\"']?pm release", "cd /tmp/rel-v[^/\\s]*"], allowCwd: ["/tmp/rel2"] } });
    for (const [c, cwd] of [["scripts/heavy.sh \"pm release\" pnpm test:all", "/x"], ["cd /tmp/rel-v1 && pnpm test:all", "/x"], ["pnpm test:all", "/tmp/rel2"], ["pnpm typecheck", "/tmp/rel2/a"]]) {
      expect(hook({ tool_name: "Bash", tool_input: { command: c }, cwd }), c).toContain("(D261)");
      expect(bash(c, cwd), c).toBe("");
    }
    expect(pm("cd /tmp/rel-v1 && pnpm build")).toBe("");
    // members run their tests on the PC and their typecheck in the laptop's slot (T298)
    for (const c of ["ringmaster laptop tsc --noEmit", "ringmaster heavy mt1 --kind suite --on pc pnpm test", "ringmaster heavy t --kind suite --on pc pnpm vitest run test/harness.test.ts"]) expect(bash(c), c).toBe("");
  });

  it("lets members run them on the laptop while the PC is down or not set up, one at a time in its slot; the PM's refusals stay (D262, T298)", () => {
    const heavy = ["pnpm test", "pnpm build", "node board/e2e/capture.mjs u o", "chromium --headless http://x", "pnpm vitest run test/a.test.ts", "tsc --noEmit", "pnpm lint"];
    const slot = (c: string, extra: Record<string, string> = {}) => hook({ tool_name: "Bash", tool_input: { command: c }, cwd: "/x" }, extra);
    // not set up: no PC in the machine config or the project's
    for (const c of heavy) {
      expect(slot(c, { RINGMASTER_PC: "" }), c).toContain("ringmaster laptop <the same command>");
      expect(slot(c, { RINGMASTER_PC: "" }), c).toContain("with the PC down");
      expect(slot(`ringmaster laptop ${c}`, { RINGMASTER_PC: "" }), c).toBe("");
    }
    expect(hook({ tool_name: "Bash", tool_input: { command: "pnpm test" }, cwd: "/x" }, { ...PM, RINGMASTER_PC: "" })).toContain("(D261)");
    // set up but down: heavy's last probe left pc-down.json
    write(state + "/pc-down.json", { since: "2026-11-23T09:00:00" });
    for (const c of heavy) {
      expect(bash(c), c).toContain("ringmaster laptop");
      expect(bash(`ringmaster laptop ${c}`), c).toBe("");
      // a heavy job on the laptop takes the same slot
      expect(bash(`ringmaster heavy x --kind suite ${c}`), c).toBe("");
    }
    for (const c of ["pnpm test", "pnpm vitest run test/a.test.ts", "tsc --noEmit"]) expect(hook({ tool_name: "Bash", tool_input: { command: c }, cwd: "/x" }), c).toContain("(D261)");
    expect(hook({ tool_name: "Bash", tool_input: { command: "ringmaster laptop pnpm build" }, cwd: "/x" })).toBe("");
    // back up: heavy reached it and removed the file
    fs.rmSync(state + "/pc-down.json");
    for (const c of heavy.slice(0, 5)) expect(bash(`ringmaster laptop ${c}`), c).toContain("while the PC is up");
    for (const c of heavy.slice(5)) expect(bash(`ringmaster laptop ${c}`), c).toBe("");
  });

  it("Ringmaster's own config: its whole suite and its doorbell tests go to the PC (Q417, replacing D266; T298)", () => {
    const own = (command: string) => hook({ tool_name: "Bash", tool_input: { command }, cwd: ROOT }, { RINGMASTER_PROJECT_CONFIG: ROOT + "/.ringmaster/config.json" });
    expect(own("pnpm test")).toContain("No whole-suite");
    for (const c of ["pnpm test:doorbell", "pnpm run test:doorbell", "claude plugin test doorbell"]) {
      expect(own(c), c).toContain("ringmaster heavy <label> --kind suite --on pc");
      expect(own(`ringmaster laptop ${c}`), c).toContain("No test runs");
      expect(own(`ringmaster heavy d --kind suite --on pc ${c}`), c).toBe("");
    }
    expect(own("claude plugin validate doorbell")).toBe("");
  });

  it("denies whole-suite runs by the config's rules: an example project's", () => {
    config({ wholeSuite: {
      scripts: ["test:all"],
      wrappers: { "heavy.sh": { args: 1, flags: ["--kind", "--on", "--out"] } },
      allow: ["scripts/heavy\\.sh\\s+[\"']?pm release", "cd /tmp/claude-1000/rel-main\\b"],
      allowPart: ["heavy\\.sh\\b.*\\s--on\\s+pc\\b"],
      allowCwd: ["/tmp/claude-1000/rel-main"],
    } });
    for (const c of ["pnpm test", "pnpm test -- --reporter=dot", "pnpm vitest run", "npx vitest", "pnpm test:all", "cd x && TEST_ALL=1 pnpm vitest run", "scripts/heavy.sh tests pnpm test", "scripts/heavy.sh run --kind suite pnpm test:all", "scripts/heavy.sh run --on laptop --kind suite pnpm test", "scripts/heavy.sh x --on pc true && pnpm test:all", "ringmaster heavy s --kind suite pnpm test", "bin/ringmaster heavy s pnpm test:all"])
      expect(bash(c), c).toContain("No whole-suite");
    for (const c of ["pnpm vitest run test/harness.test.ts", "pnpm test test/a.test.ts", "scripts/heavy.sh one --kind suite pnpm vitest run test/a.test.ts"]) expect(bash(c), c).toContain("No test runs");
    for (const c of ["ringmaster laptop pnpm typecheck", "scripts/heavy.sh t pnpm typecheck", "grep vitest package.json", "scripts/heavy.sh \"pm release\" pnpm test:all", "scripts/heavy.sh \"pm release\" --kind suite pnpm test:all", "scripts/heavy.sh one --kind suite --on pc pnpm vitest run test/a.test.ts", "scripts/heavy.sh suite-run --kind suite --on pc pnpm test:all", "scripts/heavy.sh s --on pc pnpm test", "cd /tmp/claude-1000/rel-main && pnpm test:all", "ringmaster heavy suite --kind suite --on pc pnpm test", "bin/ringmaster heavy s --on pc pnpm test:all"])
      expect(bash(c), c).toBe("");
    expect(bash("pnpm test:all", "/tmp/claude-1000/rel-main")).toBe("");
    expect(bash("pnpm test:all", "/tmp/claude-1000/rel-main-other")).toContain("No whole-suite");
  });

  it("lets the PM start a reviewer on any model, and keeps its Bash to looking", () => {
    expect(hook({ tool_name: "Agent", tool_input: { subagent_type: "reviewer", model: "fable", description: "r" } })).toBe("");
    const rb = (command: string) => hook({ tool_name: "Bash", agent_type: "reviewer", tool_input: { command } });
    for (const c of ["git diff main..HEAD", "git log --oneline -5", "cat a | grep b", "ls 2>/dev/null"]) expect(rb(c), c).toBe("");
    for (const c of ["git commit -m x", "echo x > f", "sed -i s/a/b/ f", "cd x && rm f", "pnpm test test/a.test.ts"]) expect(rb(c), c).toContain("read-only");
  });
});

describe("report.sh", () => {
  it("appends a line to the member's inbox in the main checkout, from a worktree, with the head on done", () => {
    git("init", "-q", "-b", "main");
    git("commit", "-q", "--allow-empty", "-m", "x");
    git("worktree", "add", "-q", dir + "/team/eng1", "-b", "feature/x");
    const run = (...a: string[]) => execFileSync("bash", [CORE + "/report.sh", ...a], { cwd: dir + "/team/eng1", env: env({ RINGMASTER_PROJECT: "" }), encoding: "utf8" });
    expect(run("progress", "step one")).toContain("Don't message the PM");
    expect(run("done", "it landed")).toMatch(/send the PM one line.*: it landed\n$/);
    // done names the queued cards nobody has held, so the PM triages as it hears
    write(data("next.json"), [{ category: "feature", at: "t", text: "a", id: "T30" }, { category: "feature", at: "t", text: "b", id: "T31", hold: { reason: "x", at: "t" } }, { category: "feature", at: "t", text: "c", id: "T32" }]);
    expect(run("done", "again")).toMatch(/: again · 2 cards queued: T30, T32\n$/);
    expect(run("blocked", "stuck")).toMatch(/: stuck\n$/);
    const lines = fs.readFileSync(data("inbox/eng1.jsonl"), "utf8").trim().split("\n").map(l => JSON.parse(l));
    expect(lines.map(l => l.kind + ":" + l.text)).toEqual(["progress:step one", "done:it landed", "done:again", "blocked:stuck"]);
    expect(lines[1].hash).toMatch(/^[0-9a-f]{8}$/);
    // done carries the worktree's branch (a send-back resumes that branch's conversation, core/reply.mjs); others don't
    expect(lines.map(l => l.branch ?? null)).toEqual([null, "feature/x", "feature/x", null]);
    expect(fs.existsSync(dir + "/team/eng1/.ringmaster/inbox")).toBe(false);
    expect(() => execFileSync("bash", [CORE + "/report.sh", "later", "x"], { env: env(), stdio: "pipe" })).toThrow();
  });

  it("rings the PM on question and blocked: a member line in bell.jsonl where the board writes its own", () => {
    const run = (...a: string[]) => execFileSync("bash", [CORE + "/report.sh", ...a], { cwd: repo, env: env({ REPORT_NAME: "eng10" }), encoding: "utf8" });
    const bells = (f: string) => fs.existsSync(f) ? fs.readFileSync(f, "utf8").trim().split("\n").map(l => JSON.parse(l)) : [];
    // not registered yet (the PM on its old harness): the state folder, nothing in the checkout
    run("question", "which port?");
    expect(bells(data("bell.jsonl"))).toEqual([]);
    expect(bells(state + "/bell.jsonl")).toMatchObject([{ v: 1, kind: "member", who: "eng10", said: "question", text: "which port?" }]);
    write(dir + "/machine.json", { projects: [repo] });
    run("progress", "step one");
    run("done", "landed");
    run("blocked", "no PC");
    run("question", "and the other?");
    const b = bells(data("bell.jsonl"));
    expect(b.map(l => `${l.who} ${l.said}: ${l.text}`)).toEqual(["eng10 blocked: no PC", "eng10 question: and the other?"]);
    expect(Date.parse(b[0].at)).toBeGreaterThan(0);
    const inbox = fs.readFileSync(data("inbox/eng10.jsonl"), "utf8").trim().split("\n").map(l => JSON.parse(l).kind);
    expect(inbox).toEqual(["question", "progress", "done", "blocked", "question"]);
    // a rebase after the harness's notice (T85): the inbox only, no bell, and no message to send
    const said = run("rebased", "T5 rebased onto main, checks green");
    expect(said).toContain("Don't message the PM");
    expect(said).not.toContain("SendMessage");
    expect(bells(data("bell.jsonl")).length).toBe(2);
    expect(JSON.parse(fs.readFileSync(data("inbox/eng10.jsonl"), "utf8").trim().split("\n").pop()!)).toMatchObject({ kind: "rebased", text: "T5 rebased onto main, checks green" });
  });
});

describe("ringmaster reply", () => {
  it("records the PM's answer in the member's inbox and says to send it with SendMessage too", () => {
    write(data("inbox/eng10.jsonl"), JSON.stringify({ at: "2026-11-23T01:00:00Z", kind: "question", text: "which port?" }) + "\n");
    const out = execFileSync("bash", [BIN, "reply", "eng10", "4790,", "the", "previews", "port"], { env: env(), encoding: "utf8" });
    expect(out).toContain('answers its question "which port?"');
    expect(out).toContain("SendMessage");
    const lines = fs.readFileSync(data("inbox/eng10.jsonl"), "utf8").trim().split("\n").map(l => JSON.parse(l));
    expect(lines[1]).toMatchObject({ kind: "answer", text: "4790, the previews port" });
    expect(Date.parse(lines[1].at)).toBeGreaterThan(0);
    expect(execFileSync("bash", [BIN, "reply", "eng2", "ok"], { env: env(), encoding: "utf8" })).toContain("had nothing open");
    for (const bad of [["reply", "eng10"], ["reply", "../x", "hi"]]) expect(spawnSync("bash", [BIN, ...bad], { env: env() }).status).toBe(2);
  });
});

describe("task briefs and the team", () => {
  beforeEach(() => {
    git("init", "-q", "-b", "main");
    write(data("decided.md"), "# Decided\n\n## Mixer\n- D1 · 2026-11-20 · Mixer glass: frosted or clear? — clear, with a faint rim\n");
    git("add", "-A"); git("commit", "-q", "-m", "x");
  });

  it("new-task fills Settled from the ledger, from the playbook's template when the project has none", () => {
    const out = execFileSync("node", [CORE + "/new-task.mjs", "T1", "glass", "Mixer glass rim", "Mixer"], { env: env(), encoding: "utf8" }).trim();
    expect(out).toBe(data("tasks/T1-glass.md"));
    const body = fs.readFileSync(out, "utf8");
    expect(body).toMatch(/^# T1: Mixer glass rim/);
    expect(body).toContain("Settled:\n- [Mixer] D1 · 2026-11-20 · Mixer glass: frosted or clear? — clear, with a faint rim");
    expect(body).not.toContain("<!--");
    for (const l of ["Target:", "Done =", "Stop if:"]) expect(body).toContain(l);
  });

  it("new-task --body writes the body from a file or stdin and keeps the filled Settled (T152); a body team would refuse writes nothing", () => {
    const body = "Target: the test\n\nDone = it passes\n\n## Steps\n1. do it\n\nStop if: it doesn't\n\nSettled: <stale, dropped>\n- old line\n";
    write(path.join(dir, "body.md"), body);
    const run = (input: string | undefined, ...a: string[]) => spawnSync("node", [CORE + "/new-task.mjs", ...a], { env: env(), encoding: "utf8", input });
    const r = run(undefined, "T1", "glass", "Mixer glass rim", "Mixer", "--body", path.join(dir, "body.md"));
    expect([r.status, r.stderr]).toEqual([0, ""]);
    expect(fs.readFileSync(data("tasks/T1-glass.md"), "utf8")).toBe("# T1: Mixer glass rim\n\nTarget: the test\n\nDone = it passes\n\n## Steps\n1. do it\n\nStop if: it doesn't\n\nSettled:\n- [Mixer] D1 · 2026-11-20 · Mixer glass: frosted or clear? — clear, with a faint rim\n");
    // stdin, with its own heading kept
    expect(run("# T2: Own heading\n\n" + body, "T2", "own", "Own heading", "--body", "-").status).toBe(0);
    const t2 = fs.readFileSync(data("tasks/T2-own.md"), "utf8");
    expect(t2).toMatch(/^# T2: Own heading\n\nTarget: the test/);
    expect(t2).not.toContain("old line");
    // missing Stop if: refused, nothing written
    const bad = run("Target: x\nDone = y\n", "T3", "bad", "Bad", "--body", "-");
    expect([bad.status, bad.stderr]).toEqual([1, expect.stringContaining("the body is missing Stop if:")]);
    expect(fs.existsSync(data("tasks/T3-bad.md"))).toBe(false);
  });

  it("new-task warns when an item taken from the queue has no brief and the new ID isn't its code", () => {
    write(data("taken.json"), [{ id: "T28", text: "tune audio", at: "t" }]);
    const run = (...a: string[]) => spawnSync("node", [CORE + "/new-task.mjs", ...a], { env: env(), encoding: "utf8" });
    const wrong = run("QC9", "slug", "A title");
    expect(wrong.status).toBe(0);
    expect(wrong.stderr).toContain(`warning: QC9 isn't a queue code; taken from the queue without a brief: T28 "tune audio".`);
    expect(fs.existsSync(data("tasks/QC9-slug.md"))).toBe(true);
    // its own code: no warning; and once T28 has a brief, other IDs don't warn either
    const own = run("T28", "audio", "Tune audio");
    expect(own.status).toBe(0);
    expect(own.stderr).toBe("");
    expect(run("QC10", "other", "Another").stderr).toBe("");
  });

  it("new-task doesn't warn when the new ID is any taken card's code, even if another taken card has no brief", () => {
    write(data("taken.json"), [{ id: "T22", text: "a", at: "t" }, { id: "T28", text: "b", at: "t" }]);
    const r = spawnSync("node", [CORE + "/new-task.mjs", "T22", "a", "A"], { env: env(), encoding: "utf8" });
    expect(r.status).toBe(0);
    expect(r.stderr).toBe("");
  });

  it("status matches an exact who before a prefix", () => {
    write(data("team-status.json"), { updated: "x", people: [{ who: "eng1" }, { who: "eng10" }], done: [] });
    const run = (k: string) => spawnSync("node", [CORE + "/status.mjs", JSON.stringify({ [k]: "busy" })], { env: env(), encoding: "utf8" });
    expect(run("eng1").status).toBe(0);
    const people = read(data("team-status.json")).people;
    expect(people[0].now).toBe("busy");
    expect(people[1].now).toBeUndefined();
    write(data("team-status.json"), { updated: "x", people: [{ who: "eng10" }, { who: "eng11" }], done: [] });
    expect(run("eng1").stderr).toContain("NO UNIQUE MATCH");
    expect(run("eng11").status).toBe(0);
  });

  it("team refuses a brief missing its required lines, before touching any worktree", () => {
    write(data("tasks/T2-x.md"), "# T2\n\nTarget: a.png\n\nDone = it works\n");
    git("add", "-A"); git("commit", "-q", "-m", "brief");
    const r = spawnSync(BIN, ["team", "engx", "feature/x", ".ringmaster/tasks/T2-x.md"], { env: env(), encoding: "utf8" });
    expect(r.stderr).toContain("missing Stop if: Settled:");
    expect(fs.existsSync(path.join(dir, "proj-team"))).toBe(false);
  });

  it("team opens a member in its own worktree, with its role, install and tools from the config", { timeout: 30_000 }, async () => {
    write(data("tasks/T3-y.md"), "# T3\n\nTarget: x\n\nDone = y\n\nStop if: z\n\nSettled: none\n");
    git("add", "-A"); git("commit", "-q", "-m", "brief");
    config({ roles: { "*": "docs/ROLE.md" }, readFirst: ["AGENTS.md"], install: "touch installed", allowedTools: ["Bash(pnpm:*)"] });
    // the terminal: a stand-in that records what it was asked to run
    const term = dir + "/term", rec = dir + "/term.args";
    // written whole, then renamed into place: the test reads it as soon as it exists
    write(term, `#!/bin/bash\n{ printf '%s\\n' "$PWD" "$@"; env | grep '^RINGMASTER_'; } > "${rec}.tmp" && mv "${rec}.tmp" "${rec}"\n`);
    fs.chmodSync(term, 0o755);
    write(dir + "/machine.json", { terminal: term });
    const r = spawnSync(BIN, ["team", "lev", "feature/y", ".ringmaster/tasks/T3-y.md"], { env: env(PM), encoding: "utf8" });
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain(`Opened lev in ${dir}/proj-team/lev on feature/y`);
    const wt = dir + "/proj-team/lev";
    expect(execFileSync("git", ["-C", wt, "branch", "--show-current"], { encoding: "utf8" }).trim()).toBe("feature/y");
    expect(fs.existsSync(wt + "/installed")).toBe(true);
    for (let i = 0; i < 50 && !fs.existsSync(rec); i++) await new Promise(res => setTimeout(res, 100));
    const args = fs.readFileSync(rec, "utf8");
    expect(args.split("\n")[0]).toBe(wt);
    expect(args).toContain("You are proj-lev (lev on the board) on the proj team.");
    expect(args).toContain(`Read AGENTS.md, then docs/ROLE.md (your role), then ${repo}/.ringmaster/tasks/T3-y.md (your task).`);
    expect(args).toContain(`${dir}/h/current/core/report.sh progress`);
    expect(args).toContain("Bash(pnpm:*)");
    expect(args).toContain(`RINGMASTER_PROJECT=${repo}`);
    expect(args).not.toContain("RINGMASTER_PM");
  });

  describe("a brief in a git-ignored notes folder", () => {
    const GOOD = "# T4\n\nTarget: x\n\nDone = y\n\nStop if: z\n\nSettled: none\n";
    let rec: string;
    beforeEach(() => {
      write(repo + "/.gitignore", "notes/\n");
      git("add", "-A"); git("commit", "-q", "-m", "ignore notes");
      config({ dataDir: "notes" });
      const term = dir + "/term"; rec = dir + "/term.args";
      write(term, `#!/bin/bash\n{ printf '%s\\n' "$@"; } > "${rec}.tmp" && mv "${rec}.tmp" "${rec}"\n`);
      fs.chmodSync(term, 0o755);
      write(dir + "/machine.json", { terminal: term });
    });
    const team = (brief: string) => spawnSync(BIN, ["team", "lev", "feature/n", brief], { env: env(PM), encoding: "utf8" });
    const prompt = async () => {
      for (let i = 0; i < 50 && !fs.existsSync(rec); i++) await new Promise(res => setTimeout(res, 100));
      return fs.readFileSync(rec, "utf8");
    };

    it("is accepted by absolute path, which the member's prompt carries", { timeout: 30_000 }, async () => {
      write(repo + "/notes/tasks/T4-n.md", GOOD);
      const r = team(repo + "/notes/tasks/T4-n.md");
      expect(r.status, r.stderr).toBe(0);
      expect(await prompt()).toContain(`then ${repo}/notes/tasks/T4-n.md (your task).`);
    });

    it("is accepted by a path relative to the data folder or to the project, passed as an absolute path", { timeout: 30_000 }, async () => {
      write(repo + "/notes/tasks/T4-n.md", GOOD);
      const r = team("tasks/T4-n.md");
      expect(r.status, r.stderr).toBe(0);
      expect(await prompt()).toContain(`then ${repo}/notes/tasks/T4-n.md (your task).`);
      fs.rmSync(rec); spawnSync(BIN, ["close", "lev", "--force"], { env: env(PM) });
      const r2 = team("notes/tasks/T4-n.md");
      expect(r2.status, r2.stderr).toBe(0);
      expect(await prompt()).toContain(`then ${repo}/notes/tasks/T4-n.md (your task).`);
    });

    it("still reads a brief from git, and passes its path as given", { timeout: 30_000 }, async () => {
      // only in git: on the branch, not in the project's checkout
      git("switch", "-q", "-c", "feature/n");
      write(repo + "/docs/T5.md", GOOD);
      git("add", "-A"); git("commit", "-q", "-m", "brief");
      git("switch", "-q", "main");
      expect(fs.existsSync(repo + "/docs/T5.md")).toBe(false);
      const r = team("docs/T5.md");
      expect(r.status, r.stderr).toBe(0);
      expect(await prompt()).toContain("then docs/T5.md (your task).");
    });

    it("refuses a missing brief and an incomplete one on disk, as before", () => {
      expect(team(repo + "/notes/tasks/none.md").stderr).toContain(`no brief ${repo}/notes/tasks/none.md (on feature/n or main)`);
      write(repo + "/notes/tasks/T6.md", "# T6\n\nTarget: a\n");
      const r = team(repo + "/notes/tasks/T6.md");
      expect(r.status).toBe(1);
      expect(r.stderr).toContain("missing Done = Stop if: Settled:");
      expect(fs.existsSync(path.join(dir, "proj-team"))).toBe(false);
    });
  });
});

describe("session-context handoff", () => {
  const ctxFor = (source?: string) => JSON.parse(execFileSync("node", [CORE + "/session-context.mjs"], { env: env(PM), input: JSON.stringify(source ? { source } : {}), encoding: "utf8" })).hookSpecificOutput.additionalContext as string;
  const handoff = () => data("PM-HANDOFF.md");

  it("includes the handoff on a fresh start", () => {
    fs.writeFileSync(handoff(), "Pick up T9 first.");
    for (const c of [ctxFor("startup"), ctxFor("clear"), ctxFor()]) {
      expect(c).toContain("Your handoff (.ringmaster/PM-HANDOFF.md), written by the PM before you: read it as your starting point.");
      expect(c).toContain("Pick up T9 first.");
    }
  });
  it("leaves it out on resume and compact", () => {
    fs.writeFileSync(handoff(), "Pick up T9 first.");
    expect(ctxFor("resume")).not.toContain("Your handoff");
    expect(ctxFor("compact")).not.toContain("Pick up T9");
  });
  it("adds nothing when there is no handoff file", () => {
    fs.rmSync(handoff(), { force: true });
    expect(ctxFor("startup")).not.toContain("Your handoff");
  });
  it("cuts the handoff at 20,000 characters and says where the rest is", () => {
    fs.writeFileSync(handoff(), "a".repeat(20_000) + "TAILMARK");
    const c = ctxFor("startup");
    expect(c).not.toContain("TAILMARK");
    expect(c).toContain("[cut at 20000 characters: the rest is in .ringmaster/PM-HANDOFF.md]");
  });
});

describe("compaction counter (T50)", () => {
  const start = (source: string, session_id = "s1") => execFileSync("node", [CORE + "/session-context.mjs"], { env: env(PM), input: JSON.stringify({ source, session_id }), encoding: "utf8" });
  const count = () => read(state + "/pm-compactions.json");
  it("counts each compaction of a session; a new session (startup, /clear) starts at 0; a resume keeps the count", () => {
    start("startup");
    expect(count()).toEqual({ session: "s1", count: 0 });
    start("compact"); start("compact");
    expect(count()).toEqual({ session: "s1", count: 2 });
    start("resume");
    expect(count()).toEqual({ session: "s1", count: 2 });
    start("clear", "s2");
    expect(count()).toEqual({ session: "s2", count: 0 });
    start("compact", "s2");
    expect(count()).toEqual({ session: "s2", count: 1 });
    // a compact of a session never seen starts it at 1
    start("compact", "s3");
    expect(count()).toEqual({ session: "s3", count: 1 });
  });
  it("only the PM counts; the context still comes when the state can't be written", () => {
    execFileSync("node", [CORE + "/session-context.mjs"], { env: env({}), input: JSON.stringify({ source: "compact", session_id: "s1" }), encoding: "utf8" });
    expect(fs.existsSync(state + "/pm-compactions.json")).toBe(false);
    fs.writeFileSync(state, "not a folder");
    expect(start("compact")).toContain("additionalContext");
  });
});

describe("pre-compact (T50)", () => {
  const steer = (extra: Record<string, string> = PM) => execFileSync("node", [CORE + "/pre-compact.mjs"], { env: env(extra), input: JSON.stringify({ hook_event_name: "PreCompact", trigger: "auto" }), encoding: "utf8" });

  it("is built from the data files: open items, members in flight, held cards, the handoff's promises; no file dumps", () => {
    write(data("decisions.json"), { decide: [{ id: "D400", title: "Tray colour", q: "Which?" }], look: [{ id: "L401", title: "The tray", what: "Open it" }], run: [{ id: "R402", title: "Live restart", what: "Press it" }] });
    write(data("team-status.json"), { updated: new Date().toISOString(), done: ["T1 merged"], people: [
      { who: "PM", now: "reviewing T50" },
      { who: "eng1 (interface)", now: "T50 PM restart: step 5", branch: "feature/old", next: ["T60 next"] },
      { who: "eng2", now: "" },
    ] });
    write(state + "/sessions.json", { members: [{ name: "eng1", branch: "feature/t50-pm-restart", task: "private/tasks/T50.md" }] });
    write(state + "/merge-heads.json", { "feature/t50-pm-restart": { head: "abc1234567", id: "D399", at: "t" } });
    write(data("inbox/eng1.jsonl"), JSON.stringify({ at: "t", kind: "progress", text: "step 4 done" }) + "\n");
    write(data("next.json"), [{ category: "feature", id: "T34", text: "release count", hold: { reason: "after T44 lands", at: "t" } }, { category: "feature", id: "T61", text: "free card" }]);
    write(data("PM-HANDOFF.md"), "# PM handoff\n\n## In flight\nlots of things\n\n## Promises / reminders\n- Remind the designer: omarchy-update\n- Recreate the check-in cron after a /clear\n\n## Later\nnot this\n");
    const out = steer();
    expect(out).toContain("You are the PM of the proj team");
    for (const s of ["D400 (decide) Tray colour", "L401 (look) The tray", "R402 (run) Live restart"]) expect(out).toContain(s);
    expect(out).toContain("- eng1: T50 PM restart: step 5; branch feature/t50-pm-restart (reviewed head abc1234567); next: T60 next; last report (progress): step 4 done");
    expect(out).toContain("- you (PM): reviewing T50");
    expect(out).not.toContain("eng2");
    expect(out).toContain("T34 release count: after T44 lands");
    expect(out).toContain("Queued cards not yet taken: T61 free card");
    expect(out).toContain("- Remind the designer: omarchy-update");
    expect(out).toContain("Recreate the check-in cron");
    expect(out).not.toContain("lots of things");
    expect(out).not.toContain("not this");
    expect(out).toContain("Drop: file contents and diffs");
    expect(out.length).toBeLessThan(3000);
  });
  it("says so when nothing is open, and stays quiet outside the PM", () => {
    const out = steer();
    expect(out).toContain("The board has no open items.");
    expect(out).toContain("No member is in flight.");
    expect(out).toContain("Any promise made to the designer and not yet kept.");
    expect(steer({})).toBe("");
  });
  it("stamps the compaction's time and session for Respond (T281); only the PM's", () => {
    const run = (extra: Record<string, string>) => execFileSync("node", [CORE + "/pre-compact.mjs"], { env: env(extra), input: JSON.stringify({ hook_event_name: "PreCompact", trigger: "auto", session_id: "s1" }), encoding: "utf8" });
    run({});
    expect(fs.existsSync(state + "/pm-compacted.json")).toBe(false);
    const before = Date.now();
    expect(run(PM)).toContain("You are the PM");
    const stamp = read(state + "/pm-compacted.json");
    expect(stamp.session).toBe("s1");
    expect(Date.parse(stamp.at)).toBeGreaterThanOrEqual(before - 1000);
    // the hook itself with no session id, and with stdin that isn't JSON: no stamp, and the steer still goes out
    fs.rmSync(state + "/pm-compacted.json");
    for (const input of [JSON.stringify({ hook_event_name: "PreCompact", trigger: "auto" }), "not json {"]) {
      expect(execFileSync("node", [CORE + "/pre-compact.mjs"], { env: env(PM), input, encoding: "utf8" })).toContain("You are the PM");
      expect(fs.existsSync(state + "/pm-compacted.json")).toBe(false);
    }
  });
  it("is the PM's PreCompact hook", () => {
    const hooks = read(CORE + "/settings/pm-settings.json").hooks;
    expect(JSON.stringify(hooks.PreCompact)).toContain("core/pre-compact.mjs");
  });
});

describe("next.mjs", () => {
  it("lists the designer's queue and takes an item off; a fresh PM is told about it", () => {
    write(data("next.json"), [{ category: "feature", at: "2026-11-22T12:00:00Z", text: "fix the mixer rim" }, { category: "feature", at: "2026-11-22T12:01:00Z", text: "tune audio" }]);
    const run = (...a: string[]) => execFileSync("node", [CORE + "/next.mjs", ...a], { env: env(PM), encoding: "utf8" });
    const ctx = JSON.parse(execFileSync("node", [CORE + "/session-context.mjs"], { env: env(PM), encoding: "utf8" })).hookSpecificOutput.additionalContext;
    expect(ctx).toContain("1. fix the mixer rim");
    expect(ctx).toContain("ringmaster next take <n>");
    expect(run()).toContain("2. [feature] tune audio");
    expect(run("take", "1").trim()).toBe("fix the mixer rim");
    expect(read(data("next.json")).map((x: { text: string }) => x.text)).toEqual(["tune audio"]);
    expect(() => execFileSync("node", [CORE + "/next.mjs", "take", "5"], { env: env(), stdio: "pipe" })).toThrow();
    // by card number, wherever the line sits now
    write(data("next.json"), [{ category: "feature", at: "t", text: "a", id: "T1" }, { category: "feature", at: "t", text: "b", id: "T2" }]);
    expect(run().split("\n")[1]).toContain("2. T2 [feature] b");
    expect(run("take", "T2").trim()).toBe("b");
    expect(read(data("next.json")).map((x: { id: string }) => x.id)).toEqual(["T1"]);
  });

  it("take records the item in taken.json under its card number, or under --as", () => {
    write(data("next.json"), [{ category: "feature", at: "t", text: "a", id: "T28" }, { category: "feature", at: "t", text: "b" }, { category: "feature", at: "t", text: "c", id: "T9" }]);
    const run = (...a: string[]) => execFileSync("node", [CORE + "/next.mjs", ...a], { env: env(PM), encoding: "utf8" });
    expect(run("take", "T28").trim()).toBe("a");
    expect(read(data("taken.json")).map((x: { id: string; text: string }) => [x.id, x.text])).toEqual([["T28", "a"]]);
    // renamed as it's taken: recorded under the new code
    expect(run("take", "1", "--as", "NA1").trim()).toBe("b");
    expect(read(data("taken.json")).map((x: { id: string }) => x.id)).toEqual(["T28", "NA1"]);
    expect(run("take", "T9", "--as", "QC2").trim()).toBe("c");
    const taken = read(data("taken.json"));
    expect(taken.map((x: { id: string }) => x.id)).toEqual(["T28", "NA1", "QC2"]);
    expect(taken[0].at).toMatch(/^\d{4}-\d\d-\d\dT/);
    expect(read(data("next.json"))).toEqual([]);
    // --as with no value is a usage error and takes nothing
    write(data("next.json"), [{ category: "feature", at: "t", text: "d", id: "T5" }]);
    expect(() => execFileSync("node", [CORE + "/next.mjs", "take", "T5", "--as"], { env: env(PM), stdio: "pipe" })).toThrow();
    expect(read(data("next.json")).length).toBe(1);
  });

  it("take keeps the card's screenshots in taken.json (T73: the merge decide shows them)", () => {
    write(data("next.json"), [{ category: "feature", at: "t", text: "zooms on tap", id: "T60", images: ["attachments/a.png"] }, { category: "feature", at: "t", text: "plain", id: "T61" }]);
    const run = (...a: string[]) => execFileSync("node", [CORE + "/next.mjs", ...a], { env: env(PM), encoding: "utf8" });
    run("take", "T60");
    run("take", "T61");
    const taken = read(data("taken.json"));
    expect(taken[0].images).toEqual(["attachments/a.png"]);
    expect("images" in taken[1]).toBe(false);
  });

  it("holds an item with its reason, lists it, unholds it; take clears it", () => {
    write(data("next.json"), [{ category: "feature", at: "t", text: "a", id: "T30" }, { category: "feature", at: "t", text: "b", id: "T31" }]);
    const run = (...a: string[]) => execFileSync("node", [CORE + "/next.mjs", ...a], { env: env(PM), encoding: "utf8" });
    const fails = (...a: string[]) => spawnSync("node", [CORE + "/next.mjs", ...a], { env: env(PM), encoding: "utf8" }).status;
    run("hold", "T30", "after the switcher, same header");
    run("hold", "2", "  waits on T30 ");
    const [a, b] = read(data("next.json"));
    expect(a.hold.reason).toBe("after the switcher, same header");
    expect(a.hold.at).toMatch(/^\d{4}-\d\d-\d\dT/);
    expect(b.hold.reason).toBe("waits on T30");
    expect(run()).toContain("1. T30 [feature] a  (queued t)\n   held: after the switcher, same header");
    run("unhold", "T31");
    expect(read(data("next.json"))[1].hold).toBeUndefined();
    expect(run()).not.toContain("waits on T30");
    // no reason, or no such item: a usage error that changes nothing
    expect(fails("hold", "T31")).toBe(2);
    expect(fails("hold", "T31", "  ")).toBe(2);
    expect(fails("hold", "T99", "x")).toBe(2);
    expect(fails("unhold", "T99")).toBe(2);
    expect(read(data("next.json"))[1].hold).toBeUndefined();
    // taken: off the queue with its hold, and taken.json carries none
    expect(run("take", "T30").trim()).toBe("a");
    expect(JSON.stringify(read(data("next.json")))).not.toContain("hold");
    expect(read(data("taken.json"))[0].hold).toBeUndefined();
  });

  it("a hold names the cards it waits for with --after (T116); an unknown one is refused; one without works as before", () => {
    write(data("next.json"), [{ category: "feature", at: "t", text: "a", id: "T30" }, { category: "feature", at: "t", text: "b", id: "T31" }, { category: "feature", at: "t", text: "c", id: "T32" }]);
    // T12 finished: its taken card says so (T131: a done line naming it no longer makes it known)
    write(data("taken.json"), [{ id: "T87", text: "running", at: "t" }, { id: "T12", text: "the mixer", at: "t", finished: { by: "merge", at: "t" } }]);
    write(data("team-status.json"), { updated: new Date().toISOString(), people: [{ who: "eng2", now: "T90 · the rim" }] });
    const run = (...a: string[]) => execFileSync("node", [CORE + "/next.mjs", ...a], { env: env(PM), encoding: "utf8" });
    const fail = (...a: string[]) => spawnSync("node", [CORE + "/next.mjs", ...a], { env: env(PM), encoding: "utf8" });
    // a queued card, a taken one, a member's, a finished one's: all known; spaces or commas, any case, each once
    expect(run("hold", "T30", "after T87 and T31", "--after", "t87, T31,T87").trim()).toBe("Held: T30 (after T87, T31)");
    run("hold", "T32", "after the mixer", "--after", "T12 T90");
    const [a, , c] = read(data("next.json"));
    expect(a.hold).toEqual({ reason: "after T87 and T31", at: expect.stringMatching(/^\d{4}-/), after: ["T87", "T31"], stacked: ["T87", "T31"] });
    expect(c.hold.after).toEqual(["T12", "T90"]);
    expect(run()).toContain("1. T30 [feature] a  (queued t)\n   held: after T87 and T31 (after T87, T31)");
    // unknown, or the card itself: refused with what it looked for, nothing written
    const r = fail("hold", "T31", "x", "--after", "T87,T999");
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("T999 isn't a known card. Looked on the queue, the taken cards, the members' work and main's merges.");
    expect(fail("hold", "T31", "x", "--after", "T31").stderr).toContain("T31 is this card");
    expect(fail("hold", "T31", "x", "--after").status).toBe(2);
    expect(read(data("next.json"))[1].hold).toBeUndefined();
    // add --hold … --after the same; --after without --hold is a usage error
    expect(run("add", "d", "--hold", "after T87", "--after", "T87", "--category", "fix").trim()).toMatch(/^Queued: (T\d+ )?\[fix\] d \(held: after T87 \(after T87\)\)$/);
    expect(read(data("next.json")).at(-1).hold.after).toEqual(["T87"]);
    expect(fail("add", "e", "--hold", "x", "--after", "T404").status).toBe(2);
    expect(fail("add", "e", "--after", "T87").status).toBe(2);
    expect(read(data("next.json")).length).toBe(4);
    // an old hold, no --after: as before, no `after` key, listed with its reason alone
    run("hold", "T31", "waits on the designer");
    expect(read(data("next.json"))[1].hold).toEqual({ reason: "waits on the designer", at: expect.any(String) });
    expect(run()).toContain("held: waits on the designer\n");
  });
});

describe("ringmaster init", () => {
  it("adds its files and touches none of the project's own; a second run adds nothing", () => {
    fs.rmSync(path.join(repo, ".ringmaster"), { recursive: true });
    git("init", "-q", "-b", "main");
    const own = { "CLAUDE.md": "# mine\n", "AGENTS.md": "# rules\n", ".claude/settings.json": "{}\n", ".gitignore": "dist/\n" };
    for (const [f, t] of Object.entries(own)) write(path.join(repo, f), t);
    git("add", "-A"); git("commit", "-q", "-m", "x");
    const before = Object.fromEntries(Object.keys(own).map(f => [f, fs.statSync(path.join(repo, f)).mtimeMs]));
    const out = execFileSync(BIN, ["init"], { cwd: repo, env: env({ RINGMASTER_PROJECT: "" }), encoding: "utf8" });
    expect(out).toContain("added .ringmaster/config.json");
    for (const [f, t] of Object.entries(own)) {
      expect(fs.readFileSync(path.join(repo, f), "utf8")).toBe(t);
      expect(fs.statSync(path.join(repo, f)).mtimeMs).toBe(before[f]);
    }
    expect(git("status", "--porcelain").trim().split("\n")).toEqual(["?? .ringmaster/"]);
    expect(read(path.join(repo, ".ringmaster/config.json"))).toEqual({ name: "proj", dataDir: ".ringmaster" });
    // the volatile files stay out of git; the config, the ledger and the briefs go in
    expect(git("status", "--porcelain", "--untracked-files=all").trim().split("\n").sort()).toEqual([
      "?? .ringmaster/.gitignore", "?? .ringmaster/config.json", "?? .ringmaster/decided.md", "?? .ringmaster/tasks/.gitkeep"]);
    expect(read(dir + "/machine.json").projects).toEqual([repo]);
    expect(execFileSync(BIN, ["init"], { cwd: repo, env: env({ RINGMASTER_PROJECT: "" }), encoding: "utf8" })).toContain("set up already");
  });

  it("keeps an existing project's data folder", () => {
    config({ dataDir: "docs" });
    const out = execFileSync(BIN, ["init", "--data", ".ringmaster"], { cwd: repo, env: env(), encoding: "utf8" });
    expect(out).toContain("added docs/decided.md");
    expect(fs.existsSync(path.join(repo, ".ringmaster/.gitignore"))).toBe(false);
  });
});

describe("ringmaster install: the units", () => {
  it("puts the folders of this node and pnpm on the units' PATH; doctor says when a unit can't find one", { timeout: 120_000 }, () => {
    const src = dir + "/src", home = dir + "/home", bin = dir + "/bin";
    execFileSync("git", ["clone", "-q", ROOT, src]);
    const g = (...a: string[]) => execFileSync("git", ["-C", src, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { encoding: "utf8", stdio: "pipe" });
    g("checkout", "-q", "-B", "main", "HEAD");
    if (fs.existsSync(src + "/board")) { g("rm", "-rq", "board"); g("commit", "-qm", "no page to build"); }
    write(bin + "/systemctl", "#!/bin/sh\nexit 0\n");
    fs.chmodSync(bin + "/systemctl", 0o755);
    const e = { ...env({ RINGMASTER_HARNESS: "", RINGMASTER_CONFIG: "" }), HOME: home, PATH: bin + ":" + process.env.PATH };
    for (const k of ["RINGMASTER_HARNESS", "RINGMASTER_CONFIG"]) delete (e as Record<string, string>)[k];
    execFileSync(src + "/bin/ringmaster", ["install"], { env: e, encoding: "utf8", stdio: "pipe" });
    const unit = fs.readFileSync(home + "/.config/systemd/user/ringmaster-board.service", "utf8");
    // the timer's sync is marked (HF9: it doesn't wait for the board page)
    expect(fs.readFileSync(home + "/.config/systemd/user/ringmaster-watchdog.service", "utf8")).toMatch(/^Environment=RINGMASTER_SYNC_TIMER=1$/m);
    const dirs = /^Environment=PATH=(.*)$/m.exec(unit)![1].split(":");
    const which = (t: string) => path.dirname(execFileSync("bash", ["-c", `command -v ${t}`], { encoding: "utf8" }).trim());
    expect(dirs).toContain(which("node"));
    expect(dirs).toContain(which("pnpm"));
    // the previews service, from the same template
    const prev = fs.readFileSync(home + "/.config/systemd/user/ringmaster-previews.service", "utf8");
    expect(prev).toContain("ExecStart=%h/.local/share/ringmaster/current/bin/ringmaster previews");
    expect(prev).not.toContain("@TOOL_DIRS@");
    const doctor = () => execFileSync(home + "/.local/bin/ringmaster", ["doctor"], { env: { ...e, RINGMASTER_BOARD_PORT: "1" }, encoding: "utf8" });
    expect(doctor()).not.toContain("can't find");
    fs.writeFileSync(home + "/.config/systemd/user/ringmaster-board.service", unit.replace(/^Environment=PATH=.*$/m, "Environment=PATH=/nonexistent"));
    expect(doctor()).toContain("ringmaster-board.service can't find node or pnpm on its PATH");
  });

  it("on a Mac: launchd agents with the same PATH, no systemd units; doctor reads the agent and its plist (T272)", { timeout: 120_000 }, () => {
    const src = dir + "/src", home = dir + "/home", bin = dir + "/bin";
    execFileSync("git", ["clone", "-q", ROOT, src]);
    const g = (...a: string[]) => execFileSync("git", ["-C", src, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { encoding: "utf8", stdio: "pipe" });
    g("checkout", "-q", "-B", "main", "HEAD");
    if (fs.existsSync(src + "/board")) { g("rm", "-rq", "board"); g("commit", "-qm", "no page to build"); }
    // launchctl, a stand-in that records its calls (print finds an agent from its bootstrap to a bootout); systemctl, one
    // that must not be called
    write(bin + "/launchctl", `#!/bin/sh
echo "$*" >> ${dir}/launchctl-calls
case "$1" in
  print) [ -f "${dir}/loaded-\${2##*/}" ] || exit 113; printf '\tstate = running\n\truns = 1\n'; exit 0 ;;
  bootout) rm -f "${dir}/loaded-\${2##*/}" ;;
  bootstrap) f="\${3##*/}"; : > "${dir}/loaded-\${f%.plist}" ;;
esac
exit 0
`);
    write(bin + "/systemctl", `#!/bin/sh
echo "$*" >> ${dir}/systemctl-calls
exit 0
`);
    fs.chmodSync(bin + "/launchctl", 0o755); fs.chmodSync(bin + "/systemctl", 0o755);
    const e = { ...env({ RINGMASTER_HARNESS: "", RINGMASTER_CONFIG: "" }), HOME: home, PATH: bin + ":" + process.env.PATH, RINGMASTER_OS: "darwin" };
    for (const k of ["RINGMASTER_HARNESS", "RINGMASTER_CONFIG"]) delete (e as Record<string, string>)[k];
    execFileSync(src + "/bin/ringmaster", ["install"], { env: e, encoding: "utf8", stdio: "pipe" });
    const agents = home + "/Library/LaunchAgents";
    expect(fs.readdirSync(agents).sort()).toEqual(["com.ringmaster.board.plist", "com.ringmaster.previews.plist", "com.ringmaster.watchdog.plist"]);
    expect(fs.existsSync(home + "/.config/systemd/user")).toBe(false);
    expect(fs.existsSync(dir + "/systemctl-calls")).toBe(false);
    const uid = process.getuid!();
    expect(fs.readFileSync(dir + "/launchctl-calls", "utf8")).toContain(`bootstrap gui/${uid} ${agents}/com.ringmaster.board.plist`);
    const board = fs.readFileSync(agents + "/com.ringmaster.board.plist", "utf8");
    const dirs = /<key>PATH<\/key>\s*<string>([^<]*)<\/string>/.exec(board)![1].split(":");
    const which = (t: string) => path.dirname(execFileSync("bash", ["-c", `command -v ${t}`], { encoding: "utf8" }).trim());
    expect(dirs).toContain(which("node"));
    expect(dirs).toContain(which("pnpm"));
    expect(dirs).toContain("/opt/homebrew/bin");
    const doctor = () => execFileSync(home + "/.local/bin/ringmaster", ["doctor"], { env: { ...e, RINGMASTER_BOARD_PORT: "1" }, encoding: "utf8" });
    expect(doctor()).toMatch(/^board {5}service running; /m);
    expect(doctor()).not.toContain("can't find");
    fs.writeFileSync(agents + "/com.ringmaster.board.plist", board.replace(/(<key>PATH<\/key>\s*<string>)[^<]*/, "$1/nonexistent"));
    expect(doctor()).toContain("com.ringmaster.board can't find node or pnpm on its PATH");
  });
});

describe("main guards", () => {
  // The harness runs scripts as HARNESS/current/core/<x>.mjs, a link: process.argv[1] is the link path and
  // import.meta.url the real one, so a guard comparing them raw never runs its main block.
  const scripts = fs.readdirSync(CORE).filter(f => f.endsWith(".mjs")).map(f => [f, fs.readFileSync(path.join(CORE, f), "utf8")] as const);

  it("every script's main guard compares real paths through isMain", () => {
    const raw = scripts.filter(([f, src]) => f !== "queue-lib.mjs" && /process\.argv\[1\][^\n]*import\.meta|import\.meta[^\n]*process\.argv\[1\]|import\.meta\.main/.test(src));
    expect(raw.map(([f]) => f)).toEqual([]);
    expect(scripts.filter(([, src]) => /isMain\(import\.meta\.url\)/.test(src)).map(([f]) => f)).toEqual(["agy-member.mjs", "checkin.mjs", "codex.mjs", "commit-hook.mjs", "decisions.mjs", "doctor.mjs", "done.mjs", "frames.mjs", "heavy.mjs", "laptop.mjs", "launchd.mjs", "looks.mjs", "machine.mjs", "merge.mjs", "metrics.mjs", "page.mjs", "permission.mjs", "pm-restart.mjs", "pool.mjs", "pr.mjs", "pre-push.mjs", "previews.mjs", "proc.mjs", "release-scan.mjs", "release.mjs", "reviewed.mjs", "sessions.mjs", "show.mjs", "slots.mjs", "stats.mjs", "status.mjs", "suite.mjs", "tiers.mjs", "tool-guard.mjs", "withdraw.mjs"]);
  });

  it("guarded scripts run through a linked copy, as from HARNESS/current", () => {
    fs.mkdirSync(dir + "/h");
    fs.symlinkSync(ROOT, dir + "/h/current");
    const linked = dir + "/h/current/core";
    expect(JSON.parse(execFileSync("node", [linked + "/looks.mjs", "check"], { env: env(), encoding: "utf8" }))).toEqual({ ok: [], bad: {} });
    config({ wholeSuite: {} });
    const input = { hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command: "pnpm test" }, cwd: "/x" };
    const out = execFileSync("node", [linked + "/tool-guard.mjs"], { input: JSON.stringify(input), env: env({ RINGMASTER_PC: "pc" }), encoding: "utf8" });
    expect(JSON.parse(out).hookSpecificOutput.permissionDecisionReason).toContain("No whole-suite");
    expect(execFileSync("node", [linked + "/machine.mjs", "get", "terminal"], { env: env(), encoding: "utf8" })).toBe("\n");
  });
});

describe("the PM's session name (D252)", () => {
  const pmName = () => execFileSync("bash", ["-c", `eval "$(node ${CORE}/env.mjs)"; printf %s "$pm_name"`], { env: env(), encoding: "utf8" });
  it("is pm-<project> unless the config's pmName says otherwise", () => {
    config();
    expect(pmName()).toBe("pm-proj");
    config({ pmName: "pm-sample" });
    expect(pmName()).toBe("pm-sample");
  });
});

describe("merge guard (T48)", () => {
  const run = (script: string, ...a: string[]) => {
    try { return { out: execFileSync("node", [CORE + "/" + script, ...a], { env: env(PM), encoding: "utf8", stdio: "pipe" }), code: 0 }; }
    catch (e) { const x = e as { stdout: string; stderr: string; status: number }; return { out: x.stdout + x.stderr, code: x.status }; }
  };
  const merge = (command: string) => {
    const r = spawnSync("node", [CORE + "/tool-guard.mjs"], { input: JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command }, cwd: repo }), env: env({ ...PM, RINGMASTER_PC: "pc" }), encoding: "utf8" });
    return { deny: r.stdout ? (JSON.parse(r.stdout).hookSpecificOutput.permissionDecisionReason as string) : "", err: r.stderr };
  };
  const commit = (msg: string) => git("commit", "-q", "--allow-empty", "-m", msg);
  const queue = () => read(data("decisions.json"));
  const ask = (id: string, extra: object = {}) => run("ask.mjs", JSON.stringify({ id, feature: "F", title: `Merge ${id}?`, q: "q", newBecause: "new", kind: "feature", ...extra }));
  beforeEach(() => {
    git("init", "-q", "-b", "main");
    commit("base");
    git("checkout", "-q", "-b", "feature/x");
    commit("x1");
    git("checkout", "-q", "main");
  });

  it("ask stamps the branch head on a decide, and refuses a branch that doesn't exist", () => {
    const r = ask("D1", { branch: "feature/x" });
    expect(r.code).toBe(0);
    const head = git("rev-parse", "feature/x").trim();
    expect(queue().decide[0].head).toBe(head.slice(0, 10));
    const bad = ask("D2", { branch: "feature/nope" });
    expect(bad.code).toBe(1);
    expect(bad.out).toContain("branch feature/nope not found");
    expect(queue().decide.map((d: { id: string }) => d.id)).toEqual(["D1"]);
  });

  it("keeps the recorded head through ringmaster answer", () => {
    ask("D1", { branch: "feature/x" });
    const head = git("rev-parse", "feature/x").trim();
    run("answer.mjs", "D1", "Merge");
    expect(queue().decide).toEqual([]);
    expect(read(state + "/merge-heads.json")["feature/x"].head).toBe(head.slice(0, 10));
    expect(merge("git merge --no-ff feature/x -m 'Merge x'").deny).toBe("");
    git("checkout", "-q", "feature/x");
    commit("x2 unseen");
    git("checkout", "-q", "main");
    expect(merge("git merge --no-ff feature/x -m 'Merge x'").deny).toContain("x2 unseen");
  });

  it("refuses a merge when the branch moved past the recorded head, listing the new commits; allows it unchanged", () => {
    ask("D1", { branch: "feature/x" });
    expect(merge("git merge --no-ff feature/x -m 'Merge x'")).toEqual({ deny: "", err: "" });
    git("checkout", "-q", "feature/x");
    commit("x2 landed after review");
    git("checkout", "-q", "main");
    const r = merge("git merge --no-ff feature/x -m 'Merge x'");
    expect(r.deny).toContain("feature/x has moved");
    expect(r.deny).toContain("x2 landed after review");
    expect(r.deny).not.toContain("x1");
    expect(r.deny).toContain("re-post the look/decide");
    expect(merge("git -C . merge feature/x").deny).toContain("x2 landed after review");
    expect(merge("git merge --abort").deny).toBe("");
    expect(merge("git log feature/x").deny).toBe("");
  });

  it("allows a recorded short hash that prefixes the head, and a merge of a branch with nothing recorded, with a note", () => {
    const head = git("rev-parse", "feature/x").trim();
    write(data("decisions.json"), { decide: [{ id: "D1", branch: "feature/x", head: head.slice(0, 8) }], look: [], run: [] });
    expect(merge("git merge feature/x").deny).toBe("");
    const none = merge("git merge --no-ff feature/x -m 'with a branch name feature/y'");
    expect(none.deny).toBe("");
    write(data("decisions.json"), { decide: [], look: [], run: [] });
    expect(merge("git merge feature/x").err).toContain("no recorded head for feature/x");
  });

  it("uses the paired look's head for a decide with no branch of its own", () => {
    const head = git("rev-parse", "feature/x").trim();
    write(data("decisions.json"), { decide: [{ id: "D1", q: "Merge?" }], look: [{ id: "L1", for: "D1", branch: "feature/x", verifiedAt: head.slice(0, 10) }], run: [] });
    expect(merge("git merge feature/x").deny).toBe("");
    git("checkout", "-q", "feature/x");
    commit("x2 after the look");
    git("checkout", "-q", "main");
    expect(merge("git merge feature/x").deny).toContain("x2 after the look");
    // answering the decide keeps the look's head too
    write(data("decisions-answers.json"), { D1: "Merge" });
    run("answer.mjs", "D1");
    expect(merge("git merge feature/x").deny).toContain("x2 after the look");
  });
});

describe("watchdog: the PM at a prompt (T171)", () => {
  let claude: ReturnType<typeof spawn> | null = null;
  afterEach(() => { claude?.kill(); claude = null; });
  const SID = "87d25b16-a05f-448d-a9c7-263b3939f85e";
  /** A live process named claude in the project's root, registered as Claude Code's session pm-proj (its sessions/<pid>.json). */
  async function pm() {
    fs.copyFileSync(execFileSync("sh", ["-c", "command -v sleep"], { encoding: "utf8" }).trim(), dir + "/claude");
    fs.chmodSync(dir + "/claude", 0o755);
    claude = spawn(dir + "/claude", ["60"], { cwd: repo, stdio: "ignore" });
    const pid = claude.pid!;
    await new Promise(r => setTimeout(r, 100));
    const st = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
    const procStart = st.slice(st.lastIndexOf(")") + 2).split(" ")[19];
    write(`${dir}/sessions/${pid}.json`, { pid, sessionId: SID, cwd: repo, startedAt: Date.now() - 3600_000, procStart, name: "pm-proj" });
    return pid;
  }
  const ago = (min: number) => new Date(Date.now() - min * 60_000);
  /** The PM's transcript: an answered Bash call, then an AskUserQuestion with no result, written `min` minutes ago. */
  function transcriptAt(min: number, tool = "AskUserQuestion") {
    const input = tool === "AskUserQuestion" ? { questions: [{ question: "Deploy which build to the site?", options: [{ label: "v0.16.0" }, { label: "v0.16.1" }] }] } : { command: "git push origin main" };
    write(`${dir}/cp/${repo.replace(/[^A-Za-z0-9]/g, "-")}/${SID}.jsonl`, [
      JSON.stringify({ timestamp: ago(min + 1).toISOString(), message: { content: [{ type: "tool_use", id: "a", name: "Bash", input: { command: "ls" } }] } }),
      JSON.stringify({ timestamp: ago(min + 1).toISOString(), message: { content: [{ type: "tool_result", tool_use_id: "a" }] } }),
      JSON.stringify({ timestamp: ago(min).toISOString(), message: { content: [{ type: "tool_use", id: "b", name: tool, input }] } }),
      // the doorbell's queued lines keep coming while the dialog sits
      JSON.stringify({ type: "queue-operation", operation: "enqueue", timestamp: new Date().toISOString() }),
    ].join("\n") + "\n");
  }
  const tick = () => { execFileSync("node", [CORE + "/watchdog.mjs"], { env: env({ RINGMASTER_CLAUDE_PROJECTS: dir + "/cp" }) }); return read(data("watch.json")); };
  const hookState = (pid: number, state: string, min: number) => write(`${dir}/states/claude-${SID}.json`, { id: SID, cwd: repo, pid, state, since: Math.floor(ago(min).getTime() / 1000) });

  it("raises one alarm after 5 minutes at a dialog, naming the PM and its question, and clears it when the prompt goes", async () => {
    write(dir + "/machine.json", { promptStates: dir + "/states" });
    const pid = await pm();
    transcriptAt(6);
    // 4 minutes: nothing yet
    hookState(pid, "waiting", 4);
    expect(tick().runs).toEqual([]);
    hookState(pid, "waiting", 6);
    const w = tick();
    expect(w.runs).toHaveLength(1);
    expect(w.runs[0]).toMatchObject({ id: "W-pm-prompt", title: 'pm-proj stuck 6 min at a question: "Deploy which build to the site?"', auto: "watchdog" });
    expect(w.runs[0].what).toContain("pm-proj has been waiting at a question dialog in its window for 6 min (since ");
    expect(w.runs[0].what).toContain("ringmaster ask");
    // never a silence alarm, and the PM isn't a person on the watch
    expect(w.people).toEqual({});
    // the PM's Stop guard doesn't raise its own prompt alarm to it
    expect(guard({})).not.toContain("waiting at a prompt");
    // answered: the hook says working again; the alarm is gone
    hookState(pid, "working", 0);
    expect(tick().runs).toEqual([]);
  });

  it("logs W-pm-prompt as an incident once per raise (T180)", async () => {
    write(dir + "/machine.json", { promptStates: dir + "/states" });
    const pid = await pm();
    transcriptAt(6);
    hookState(pid, "working", 0);
    tick();
    hookState(pid, "waiting", 6);
    tick(); tick();
    const ev = () => { try { return fs.readFileSync(data("metrics/events.jsonl"), "utf8").trim().split("\n").map(l => JSON.parse(l)); } catch { return []; } };
    expect(ev()).toEqual([expect.objectContaining({ kind: "incident", area: "harness", what: 'W-pm-prompt: pm-proj stuck 6 min at a question: "Deploy which build to the site?"' })]);
    hookState(pid, "working", 0);
    tick();
    hookState(pid, "waiting", 7);
    tick();
    expect(ev()).toHaveLength(2);
  });

  it("names the command at a permission prompt; a stale hook file from another process doesn't count", async () => {
    write(dir + "/machine.json", { promptStates: dir + "/states" });
    const pid = await pm();
    transcriptAt(9, "Bash");
    hookState(pid, "waiting", 9);
    expect(tick().runs.map((r: { title: string }) => r.title)).toEqual(["pm-proj stuck 9 min at a prompt: git push origin main"]);
    hookState(pid + 1, "waiting", 9);
    expect(tick().runs).toEqual([]);
  });

  it("with no promptStates, an unanswered AskUserQuestion counts from its own time; a pending Bash call doesn't", async () => {
    await pm();
    transcriptAt(6);
    expect(tick().runs.map((r: { id: string }) => r.id)).toEqual(["W-pm-prompt"]);
    transcriptAt(3);
    expect(tick().runs).toEqual([]);
    transcriptAt(30, "Bash");
    expect(tick().runs).toEqual([]);
  });

  it("keeps a Not now for this spell while its minutes change", async () => {
    write(dir + "/machine.json", { promptStates: dir + "/states" });
    const pid = await pm();
    transcriptAt(6);
    hookState(pid, "waiting", 6);
    const first = tick().runs[0];
    const { runKey } = await import(CORE + "/queue-lib.mjs");
    write(data("watch-dismissed.json"), [runKey(first)]);
    expect(tick().runs).toEqual([]);
    // a new prompt is a new spell: it shows
    hookState(pid, "working", 0);
    tick();
    hookState(pid, "waiting", 7);
    expect(tick().runs.map((r: { id: string }) => r.id)).toEqual(["W-pm-prompt"]);
  });
});
