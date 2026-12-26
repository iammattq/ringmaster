// The harness core, run as the hooks and the CLI run it, against a scratch project (test/helpers/harness.ts): pm-guard.
// T335 split harness-core.test.ts by its describes into harness-core*.test.ts so a suite run's workers share it; the
// slow CLI runs are in harness-sync and harness-pc-start-* (T126).
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { CORE, BIN, dir, repo, state, env, PM, data, write, read, config, guard, transcript, git } from "./helpers/harness";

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

  it("leaves an answer a card waits on in the landing queue to the harness while it stands; a changed one comes back (T156, T517)", () => {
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

  it("passes an answered-Good look whose card waits in the landing queue at a moved head; a stale unanswered look still fails the gate (T544)", () => {
    git("init", "-q", "-b", "main");
    git("commit", "-q", "--allow-empty", "-m", "base");
    git("checkout", "-q", "-b", "feature/t7");
    git("commit", "-q", "--allow-empty", "-m", "the look's head");
    const checked = git("rev-parse", "HEAD").trim();
    // a landing send-back's fix moves the branch past the head the look was checked at
    git("commit", "-q", "--allow-empty", "-m", "T7 landing fix");
    write(repo + "/L7.png", "after");
    write(repo + "/L8.png", "other");
    write(repo + "/before.png", "before");
    const look = (id: string) => ({ id, title: "The header", branch: "feature/t7", verifiedAt: checked, screenshot: id + ".png", target: "before.png" });
    write(data("decisions.json"), { decide: [], look: [look("L7"), look("L8")], run: [] });
    const held = (answers: Record<string, string>) => write(state + "/held-merges.json", [{ branch: "feature/t7", id: "L7", args: ["feature/t7", "L7", "--expect", answers.L7 ?? "Good"], answers, on: "landing", at: new Date().toISOString() }]);
    // L7 answered Good and queued: passes; L8, on the same branch but not answered, still fails as stale
    held({ L7: "Good" });
    let g = guard({});
    expect(g).toContain("Looks that fail the gate");
    expect(g).toContain("L8 (stale: feature/t7");
    expect(g).not.toContain("L7 (");
    // with L8 gone, the stop goes through; Good with notes isn't a bare Good (T597: lookApproves' rule), so it gets the gate
    write(data("decisions.json"), { decide: [], look: [look("L7")], run: [] });
    expect(guard({})).toBe("");
    held({ L7: "Good: tighten the gap later" });
    expect(guard({})).toContain("L7 (stale: feature/t7");
    // a queue entry from before `answers`: its --expect stands for the answer
    write(state + "/held-merges.json", [{ branch: "feature/t7", id: "L7", args: ["feature/t7", "L7", "--expect", "Good"], at: new Date().toISOString() }]);
    expect(guard({})).toBe("");
    // a look the queue holds on another answer (Needs work), or with no queued card, gets the gate as before
    held({ L7: "Needs work: the gap" });
    expect(guard({})).toContain("L7 (stale: feature/t7");
    write(state + "/held-merges.json", []);
    expect(guard({})).toContain("L7 (stale: feature/t7");
  });

  it("passes a stale look the PM parked, or one a newer look replaces; one that is neither still fails the gate (T980)", () => {
    git("init", "-q", "-b", "main");
    git("commit", "-q", "--allow-empty", "-m", "base");
    git("checkout", "-q", "-b", "feature/t8");
    git("commit", "-q", "--allow-empty", "-m", "the look's head");
    const was = git("rev-parse", "HEAD").trim();
    // the branch is rebuilt as another commit, as T958's was
    git("reset", "-q", "--hard", "main");
    git("commit", "-q", "--allow-empty", "-m", "T8 in one commit");
    const now = git("rev-parse", "HEAD").trim();
    for (const f of ["a", "b", "before"]) write(`${repo}/${f}.png`, f);
    const old = { id: "L8", title: "The page", branch: "feature/t8", verifiedAt: was, screenshot: "a.png", target: "before.png" };
    const queue = (...look: object[]) => write(data("decisions.json"), { decide: [], look, run: [] });
    const park = (text: string) => write(state + "/parked-answers.json", { L8: { text, why: "the branch is being rebuilt", at: new Date().toISOString() } });
    queue(old);
    expect(guard({})).toContain("L8 (stale: feature/t8");
    // parked: quiet while the answer it was parked on stands, and not once that answer changes
    write(data("decisions-answers.json"), { L8: "Good" });
    park("Good");
    expect(guard({})).toBe("");
    write(data("decisions-answers.json"), { L8: "Needs work: the gap" });
    expect(guard({})).toContain("L8 (stale: feature/t8");
    // a park left behind with no answer on the board holds nothing
    write(data("decisions-answers.json"), {});
    expect(guard({})).toContain("L8 (stale: feature/t8");
    write(state + "/parked-answers.json", {});
    // replaced: its re-look shares its picture, which L-T958 was named for every turn
    const next = { ...old, id: "L8b", verifiedAt: now, relook: { of: "L8", base: was } };
    queue(old, next);
    expect(guard({})).toBe("");
    // a re-look of another branch, or from another commit than this look's, replaces nothing
    queue(old, { ...next, branch: "main", verifiedAt: git("rev-parse", "main").trim() });
    expect(guard({})).toContain("L8 (stale: feature/t8");
    queue(old, { ...next, relook: { of: "L8", base: now } });
    expect(guard({})).toContain("L8 (stale: feature/t8");
    // the newer look is still held to the gate itself
    queue(old, { ...next, screenshot: "gone.png" });
    const g = guard({});
    expect(g).toContain("L8b (screenshot gone.png not found");
    expect(g).not.toContain("L8 (");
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
    // the reply alone: a second copy by SendMessage is refused (T965, T1036)
    expect(r).toContain('ringmaster reply <member> "<answer>" (it says if anything more is needed).');
    expect(r).not.toContain("SendMessage");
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

  it("refreshes an old board's PM line itself, and reads the data folder the config names", () => {
    write(data("team-status.json"), { updated: new Date(Date.now() - 40 * 60000).toISOString(), people: [{ who: "PM", now: "On T1 (eng1)", since: "2026-01-01T00:00:00.000Z" }, { who: "eng1", now: "T1: x" }] });
    expect(guard({})).toBe("");
    const b = read(data("team-status.json"));
    expect(Date.now() - Date.parse(b.updated)).toBeLessThan(60_000);
    expect(b.people[0]).toMatchObject({ who: "PM", now: "On T1 (eng1)", since: b.updated });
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

describe("a queued card whose bell hasn't reached the PM (T1054)", () => {
  const ago = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
  const bell = (id: string, m: number) => fs.appendFileSync(state + "/bell.jsonl", JSON.stringify({ v: 1, at: ago(m), kind: "next", id, text: "a card" }) + "\n");
  const offset = (n: number) => write(state + "/bell-offset.json", { offset: n });
  const readAll = () => offset(fs.statSync(state + "/bell.jsonl").size);
  /** A transcript whose turn began `m` minutes ago. */
  const turn = (m: number) => {
    const f = path.join(dir, "turn.jsonl");
    fs.writeFileSync(f, [{ type: "user", timestamp: ago(m), message: { role: "user", content: "go" } }, { type: "assistant", timestamp: ago(0), message: { role: "assistant", content: [{ type: "text", text: "Done." }] } }].map(l => JSON.stringify(l)).join("\n") + "\n");
    return { transcript_path: f };
  };
  const NAMED = ["1 queued card has no category: T50.", "1 queued card is waiting with no reason: T50."];
  const named = (g: string) => { for (const n of NAMED) expect(g).toContain(n); };
  beforeEach(() => {
    write(data("next.json"), [{ at: ago(1), text: "a card", id: "T50" }]);
    write(state + "/doorbell.json", { version: "abc1234567", live: true });
    fs.writeFileSync(state + "/bell.jsonl", "");
    offset(0);
  });

  it("isn't named while the doorbell hasn't read its bell; once read before this turn, it is", () => {
    bell("T50", 1);
    expect(guard(turn(5))).toBe("");
    readAll();
    named(guard(turn(0)));
  });

  it("isn't named at the stop of the turn the doorbell read it in; the next turn's stop names it", () => {
    bell("T50", 1);
    readAll();
    expect(guard(turn(5))).toBe("");
    named(guard(turn(0)));
  });

  it("is named once its bell is 31 minutes old, unread or read during this turn", () => {
    bell("T50", 31);
    named(guard(turn(40)));
    readAll();
    named(guard(turn(40)));
  });

  it("is named at once with no doorbell, an old release's, or no offset", () => {
    bell("T50", 1);
    fs.rmSync(state + "/doorbell.json");
    named(guard(turn(5)));
    for (const v of ["old1234567", "new1234567"]) write(`${dir}/h/releases/${v}/doorbell/a.ts`, v);
    fs.rmSync(dir + "/h/current", { force: true });
    fs.symlinkSync("releases/new1234567", dir + "/h/current");
    write(state + "/doorbell.json", { version: "old1234567" });
    named(guard(turn(5)));
    write(state + "/doorbell.json", { version: "new1234567" });
    expect(guard(turn(5))).toBe("");
    fs.rmSync(state + "/bell-offset.json");
    named(guard(turn(5)));
  });

  it("is named with its bell unread once the PM classified it, as the doorbell won't ring it then; not on the board's guess, nor a study's own category", () => {
    const card = (extra: object) => write(data("next.json"), [{ at: ago(1), text: "a card", id: "T50", ...extra }]);
    bell("T50", 1);
    card({ category: "feature" });
    expect(guard(turn(5))).toContain(NAMED[1]);
    card({ category: "feature", categoryBy: "board" });
    expect(guard(turn(5))).toBe("");
    card({ category: "research" });
    expect(guard(turn(5))).toContain(NAMED[1]);
    fs.writeFileSync(state + "/bell.jsonl", JSON.stringify({ v: 1, at: ago(1), kind: "next", id: "T50", text: "a card", study: true }) + "\n");
    expect(guard(turn(5))).toBe("");
  });

  it("is named with its bell unread once it is held with no category, as the doorbell drops a held card's bell", () => {
    write(data("next.json"), [{ at: ago(1), text: "a card", id: "T50", hold: { at: ago(1), reason: "after the holidays" } }]);
    bell("T50", 1);
    expect(guard(turn(5))).toContain(NAMED[0]);
  });

  it("isn't named once classified after its bell was read this turn, as that bell still rings; the next turn's stop names it", () => {
    bell("T50", 1);
    readAll();
    write(data("next.json"), [{ at: ago(1), text: "a card", id: "T50", category: "feature" }]);
    expect(guard(turn(5))).toBe("");
    expect(guard(turn(0))).toContain(NAMED[1]);
  });

  it("still names a second card with no unread bell, and only that one; a member's ask line hides no card", () => {
    write(data("next.json"), [{ at: ago(1), text: "a card", id: "T51" }, { at: ago(1), text: "a card", id: "T50" }]);
    bell("T51", 1);
    fs.appendFileSync(state + "/bell.jsonl", JSON.stringify({ v: 1, at: ago(1), kind: "member", id: "T50", who: "eng2", said: "question", text: "T50?" }) + "\n");
    const g = guard(turn(5));
    named(g);
    expect(g).not.toContain("T51");
  });
});

describe("the PM's line on a stale board (T363)", () => {
  // taken at each test's start (T1012): taken once as the file loads, it was 41 min old by the last test on a busy PC
  let old = "";
  beforeEach(() => { old = new Date(Date.now() - 40 * 60_000).toISOString(); });
  const board = (people: object[]) => write(data("team-status.json"), { updated: old, people, done: [] });
  const pmRow = () => read(data("team-status.json")).people.find((p: { who: string }) => p.who === "PM");

  it("keeps the PM's words, with a new since, while every id they name is live", () => {
    board([{ who: "PM", now: "Waiting on you: Merge for the check-in fix (D-T362m). T357 sharing the PC started (eng4)", since: old }, { who: "eng4", now: "T357: share the PC — starting" }]);
    write(data("decisions.json"), { decide: [{ id: "D-T362m", title: "Merge for the check-in fix", q: "Merge?" }], look: [], run: [] });
    expect(guard({})).toBe("");
    const pm = pmRow();
    expect(pm.now).toBe("Waiting on you: Merge for the check-in fix (D-T362m). T357 sharing the PC started (eng4)");
    expect(Date.now() - Date.parse(pm.since)).toBeLessThan(60_000);
  });

  it("writes a plain line from what it knows when the PM's words name something gone, or nothing it can check", () => {
    board([{ who: "PM", now: "Waiting on you: Merge for T340 (D-T340m)", since: old }, { who: "eng3 (Opus)", now: "T368: round 2" }, { who: "eng5", now: "T358 + T359: flaky tests" }, { who: "eng2" }]);
    write(data("decisions.json"), { decide: [{ id: "D-T368", title: "Look B or C", q: "?" }, { id: "D9", title: "Old one", q: "?" }], look: [{ id: "L4", title: "The new header" }], run: [{ id: "P-eng7-1", title: "push", auto: "permission" }] });
    write(data("decisions-answers.json"), { D9: "yes" });
    write(data("next.json"), [{ at: "t", id: "T30", text: "a", category: "harness" }, { at: "t", id: "T31", text: "b", category: "harness", hold: { reason: "r", at: "t" } }]);
    guard({});
    expect(pmRow().now).toBe("Running: eng3 T368, eng5 T358+T359. Waiting on you: Look B or C (D-T368), The new header (L4). Answers to act on: D9. Queued, not started: T30.");
    // words with no id in them can't be checked: the plain line too
    board([{ who: "PM", now: "Reviewing eng3's work", since: old }, { who: "eng3", now: "T368: round 2" }]);
    write(data("decisions.json"), { decide: [], look: [], run: [] });
    write(data("decisions-answers.json"), {});
    write(data("next.json"), []);
    expect(guard({})).toBe("");
    expect(pmRow().now).toBe("Running: eng3 T368.");
  });

  it("counts a finished id as gone, even when another card mentions it in passing (review 1)", () => {
    const pm = { who: "PM", now: "T357 sharing the PC (eng4)", since: old };
    const eng5 = { who: "eng5", now: "T358: retry the flaky tests after T357's merge" };
    // merged: a done line names T357 in its final parenthetical
    write(data("team-status.json"), { updated: old, people: [pm, eng5], done: ["Share the PC between projects (T357)"] });
    guard({});
    expect(pmRow().now).toBe("Running: eng5 T358.");
    // finished on taken.json (merge or done marked it), no done line yet
    write(data("team-status.json"), { updated: old, people: [pm, eng5], done: [] });
    write(data("taken.json"), [{ id: "T357", text: "share the PC", finished: { by: "merge", at: old } }]);
    guard({});
    expect(pmRow().now).toBe("Running: eng5 T358.");
    // unfinished, the same mention keeps the PM's words
    write(data("team-status.json"), { updated: old, people: [pm, eng5], done: [] });
    write(data("taken.json"), [{ id: "T357", text: "share the PC" }]);
    guard({});
    expect(pmRow().now).toBe("T357 sharing the PC (eng4)");
  });

  it("counts an id a queue item's branch carries as live", () => {
    board([{ who: "PM", now: "Waiting on you: the merge for T360", since: old }, { who: "eng1", now: "T1: x" }]);
    write(data("decisions.json"), { decide: [{ id: "D-x9", title: "Merge the header fix", q: "Merge?", branch: "fix/t360-header" }], look: [], run: [] });
    guard({});
    expect(pmRow().now).toBe("Waiting on you: the merge for T360");
    // a branch that only starts the same (t3600) isn't it
    write(data("decisions.json"), { decide: [{ id: "D-x9", title: "Merge the header fix", q: "Merge?", branch: "fix/t3600-header" }], look: [], run: [] });
    board([{ who: "PM", now: "Waiting on you: the merge for T360", since: old }, { who: "eng1", now: "T1: x" }]);
    guard({});
    expect(pmRow().now).toBe("Running: eng1 T1. Waiting on you: Merge the header fix (D-x9).");
  });

  it("gives the board a PM row when it has none", () => {
    board([{ who: "eng1", now: "T1: x" }]);
    guard({});
    expect(read(data("team-status.json")).people[0]).toMatchObject({ who: "PM", now: "Running: eng1 T1." });
  });

  it("still sends the PM back for a member whose Claude runs with no now, naming it, and leaves the board alone; not for a parked one", () => {
    board([{ who: "PM", now: "On T1 (eng1)", since: old }, { who: "eng1", now: "T1: x" }, { who: "eng2" }]);
    write(state + "/sessions.json", { members: [{ name: "eng2", unit: "u2", tree: dir + "/proj-team/eng2", slot: true, started: Date.now() }] });
    write(dir + "/probe.json", { eng2: { unit: true, claude: 4242, status: "busy" } });
    const g = guard({});
    expect(g).toMatch(/The board \(\.ringmaster\/team-status\.json\) was last updated \d+ min ago, and eng2 has a Claude running with no now on it: set its now/);
    expect(read(data("team-status.json")).updated).toBe(old);
    board([{ who: "PM", now: "On T1 (eng1)", since: old }, { who: "eng1", now: "T1: x" }, { who: "eng2", park: "waiting on levain" }]);
    expect(guard({})).toBe("");
    expect(pmRow().now).toBe("On T1 (eng1)");
  });

  it("a fresh board is left alone", () => {
    write(data("team-status.json"), { updated: new Date().toISOString(), people: [{ who: "PM", now: "Gone T9", since: old }, { who: "eng1", now: "T1: x" }], done: [] });
    expect(guard({})).toBe("");
    expect(pmRow()).toMatchObject({ now: "Gone T9", since: old });
  });
});

describe("lineIds (T363)", () => {
  it("picks the id-like words: a capital first, a digit in it", async () => {
    const { lineIds } = await import("../core/board/pm-line.mjs");
    expect(lineIds("Waiting on you: Merge (D-T362m). T357 started (eng4), PM's v0.21.0 R-cut-v0.21.0, M6.")).toEqual(["D-T362m", "T357", "R-cut-v0.21.0", "M6"]);
    expect(lineIds("")).toEqual([]);
  });
});
