// T286: five fixes from the v0.20.0 PM review. 1: an approved answer the PM parks while it waits on a check of its own
// (`ringmaster answer --hold`) stays quiet in the Stop guard and the doorbell, shows on the member's card, is raised
// once more past 2 hours, and goes when the answer is acted on. 2: the tool guard refuses a shell write to releases.json
// (release plan into a ready version is in release.test.ts).
import { execFileSync, spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { CORE, repo, state, env, PM, data, write, read, guard } from "./helpers/harness";
import { waitOf } from "../core/board/waiting.mjs";
import { parkedItems } from "../core/board/state.mjs";

const run = (script: string, ...a: string[]) => {
  const r = spawnSync("node", [CORE + "/" + script, ...a], { env: env(PM), encoding: "utf8", cwd: repo });
  return { code: r.status, out: r.stdout + r.stderr };
};
const queue = (q: object) => write(data("decisions.json"), { decide: [], look: [], run: [], ...q });
const parked = () => read(state + "/parked-answers.json");

describe("1. a parked answer (ringmaster answer --hold)", () => {
  const D = { id: "D-T268m", title: "Merge: the release dialog (T268)", q: "q", branch: "feature/t268-dialog" };

  it("parks the designer's words with the reason; the guard stays quiet and the doorbell counts it rung", () => {
    queue({ decide: [D] });
    write(data("decisions-answers.json"), { "D-T268m": "Merge" });
    expect(guard({})).toContain('The designer answered on the board: D-T268m "Merge"');
    const r = run("answer.mjs", "--hold", "D-T268m", "the browser rerun on the PC");
    expect(r.code).toBe(0);
    expect(r.out).toContain("D-T268m parked");
    expect(parked()["D-T268m"]).toMatchObject({ text: "Merge", why: "the browser rerun on the PC" });
    expect(read(state + "/bell-rung.json")["D-T268m"]).toBe("Merge");
    expect(guard({})).toBe("");
    expect(guard({})).toBe("");
  });

  it("a changed answer isn't parked any more: the guard raises it", () => {
    queue({ decide: [D] });
    write(data("decisions-answers.json"), { "D-T268m": "Merge" });
    run("answer.mjs", "--hold", "D-T268m", "the rerun");
    write(data("decisions-answers.json"), { "D-T268m": "Hold: one more pass" });
    expect(guard({})).toContain('D-T268m "Hold: one more pass"');
  });

  it("past 2 hours it's raised once more, with its reason, then quiet again", () => {
    queue({ decide: [D] });
    write(data("decisions-answers.json"), { "D-T268m": "Merge" });
    write(state + "/parked-answers.json", { "D-T268m": { text: "Merge", why: "the browser rerun", at: new Date(Date.now() - 125 * 60_000).toISOString() } });
    const g = guard({});
    expect(g).toContain('Answers you parked over 2 hours ago: D-T268m "Merge", parked 2h 5m ago for "the browser rerun"');
    expect(g).not.toContain("The designer answered on the board");
    expect(parked()["D-T268m"].raised).toBeTruthy();
    expect(guard({})).toBe("");
  });

  it("takes off the doorbell's routine merge already waiting for the PM's idle, and says so", () => {
    queue({ decide: [D, { id: "D-x", title: "Merge: another thing entirely (T9)", q: "q", branch: "feature/t9-x" }] });
    write(data("decisions-answers.json"), { "D-T268m": "Merge", "D-x": "Merge" });
    const mine = { act: { kind: "merge", branch: "feature/t268-dialog", id: "D-T268m", answers: [["D-T268m", "Merge"], ["L-T268", "Good"]] }, at: "2026-11-28T00:00:00.000Z" };
    const other = { act: { kind: "merge", branch: "feature/t9-x", id: "D-x", answers: [["D-x", "Merge"]] }, at: "2026-11-28T00:00:00.000Z" };
    write(state + "/bell-pending.json", [mine, other]);
    const r = run("answer.mjs", "--hold", "D-T268m", "the browser rerun");
    expect(r.code).toBe(0);
    expect(r.out).toContain("the doorbell's routine act waiting for your next idle, the merge of feature/t268-dialog, is off: run it yourself when the check is back (it also covered L-T268: act on that answer too)");
    expect(read(state + "/bell-pending.json")).toEqual([other]);
    // with nothing pending for it, the output doesn't mention one
    expect(run("answer.mjs", "--hold", "D-T268m", "again").out).not.toContain("routine act");
    expect(read(state + "/bell-pending.json")).toEqual([other]);
  });

  it("refuses with no reason, an item not on the queue, or one with no answer", () => {
    queue({ decide: [D] });
    expect(run("answer.mjs", "--hold", "D-T268m").code).toBe(2);
    expect(run("answer.mjs", "--hold", "D-nope", "why").out).toContain("not on the queue");
    expect(run("answer.mjs", "--hold", "D-T268m", "why").out).toContain("hasn't answered");
  });

  it("an approval stays parked until landing or a changed answer is cleared", () => {
    queue({ decide: [D] });
    write(data("decisions-answers.json"), { "D-T268m": "Merge", "D-other": "x" });
    write(state + "/parked-answers.json", { "D-other": { text: "x", why: "w", at: new Date().toISOString() } });
    run("answer.mjs", "--hold", "D-T268m", "the rerun");
    expect(run("answer.mjs", "D-T268m").code).toBe(1);
    expect(parked()["D-T268m"].text).toBe("Merge");
    write(data("decisions-answers.json"), { "D-T268m": "Hold", "D-other": "x" });
    expect(run("answer.mjs", "D-T268m").code).toBe(0);
    expect(parked()).toEqual({ "D-other": { text: "x", why: "w", at: expect.any(String) } });
  });

  it("the member's card says it waits on the PM, and why, done or not", () => {
    const answers = { "D-T268m": "Merge" };
    const items = parkedItems({ decide: [D], look: [], run: [] }, answers, { "D-T268m": { text: "Merge", why: "the browser rerun", at: "x" } });
    expect(items).toHaveLength(1);
    // a changed answer isn't the parked one
    expect(parkedItems({ decide: [D] }, { "D-T268m": "Hold" }, { "D-T268m": { text: "Merge", why: "w" } })).toEqual([]);
    const person = { who: "eng1", now: "T268: the release dialog" };
    const want = { kind: "parked", id: "D-T268m", text: 'D-T268m answered "Merge": waiting on the PM: the browser rerun' };
    expect(waitOf({ person, line: { kind: "done", text: "landed", at: new Date().toISOString() }, codes: ["T268"], parked: items })).toEqual(want);
    expect(waitOf({ person, codes: ["T268"], parked: items })).toEqual(want);
    expect(waitOf({ person, codes: ["T999"], parked: items })).toBeNull();
  });
});

describe("2. the tool guard and releases.json", () => {
  const bash = (command: string, extra: Record<string, string> = PM) => {
    const out = execFileSync("node", [CORE + "/tool-guard.mjs"], { input: JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command }, cwd: "/x" }), env: env({ RINGMASTER_PC: "pc", ...extra }), encoding: "utf8" });
    return out ? (JSON.parse(out).hookSpecificOutput.permissionDecisionReason as string) : "";
  };
  it("refuses the PM's shell writes to it, as the board's status file's", () => {
    for (const c of [
      `node -e "const f='private/releases.json';fs.writeFileSync(f,'[]')"`,
      "cat > private/releases.json <<'EOF'\n[]\nEOF",
      "sed -i 's/ready/planned/' private/releases.json",
      "jq '.' x.json | tee private/releases.json",
      "cp /tmp/r.json private/releases.json",
    ]) expect(bash(c), c).toContain("Don't write releases.json by hand: ringmaster release plan");
  });
  it("lets reading it through, and a member's write", () => {
    for (const c of ["cat private/releases.json", "jq '.[0]' private/releases.json", "ringmaster release plan v0.21.0 T286"]) expect(bash(c), c).toBe("");
    expect(bash("cat > private/releases.json <<'EOF'\n[]\nEOF", {})).toBe("");
  });
});

describe("3. the ask check's new phrasings (core/pm-asks.mjs)", async () => {
  const { askPhrase } = await import("../core/pm-asks.mjs");
  it("catches the two the review found, and the kind beside them", () => {
    for (const [said, phrase] of [
      ["eng29 offered a free/busy list. If you want that, add it to your To do list.", "If you want that"],
      ["Two details go in unless you object: the strip keeps its colour, and the count stays faint.", "unless you object"],
      ["eng29 offered it. Add it to your To do if you'd like it built.", "Add it to your To do"],
      ["The fix is one line; let me know and I'll queue it.", "let me know"],
      ["Both work. Your call.", "Your call"],
      ["I can make it a card, or fold it into T54, if you want.", "if you want"],
      ["I'll put both forward as a harness card if you want them.", "if you want them"],
    ]) expect(askPhrase(said), said).toBe(phrase);
  });
  it("leaves the PM's real lines that only describe (and quoted text) alone", () => {
    for (const said of [
      "Step 1 is the look: you pick Good or Needs work, add notes if you want, and press Next.",
      "The Athena relay and mailbox stay parked on their branches, so nothing is lost if you want them later.",
      'T33\'s stage strip says "Review" while I\'m checking it and "For you" while it\'s your call.',
      "T40 itself still needs your call on **D312**, so T42 can't merge until you answer it.",
      "Finished cards stay in In progress until they merge, and show **For you** once it's your call.",
      "eng3 will let me know when its PC run finishes; I'll merge T281 then.",
      '> If you want that, add it to your To do list.\nForwarded from eng2; nothing for you yet.',
      'eng2 asked "your call, or the PM\'s?" and I answered it.',
    ]) expect(askPhrase(said), said).toBe("");
  });
});

describe("4. no run item that repeats a board alarm (ringmaster ask)", () => {
  const down = { id: "PC-down", title: "PC set up but unreachable since 09:12; jobs running on the laptop", what: "…", auto: "heavy" };
  const item = (title: string, what = "Press the power button.") => JSON.stringify({ kind: "run", id: "R-pc", title, what, checked: "eng3's heavy run failed at 09:12" });
  const watch = (runs: object[]) => write(data("watch.json"), { alive: {}, runs });

  it("refuses one about the PC being down while the PC-down alarm shows, naming it", () => {
    queue({});
    watch([down]);
    for (const t of ["Start the PC", "Turn on your PC", "The PC is down: switch it on", "Wake the PC so T281's suite can run"]) {
      const r = run("ask.mjs", item(t));
      expect(r.code, t).toBe(1);
      expect(r.out, t).toContain('R-pc not added: the board already shows this as PC-down ("PC set up but unreachable since 09:12');
    }
    expect(read(data("decisions.json")).run).toEqual([]);
  });

  it("refuses one whose what is about it, under another title", () => {
    queue({});
    watch([down]);
    expect(run("ask.mjs", item("One thing before T281 merges", "The PC went offline at 9; start it so the suite runs.")).out).toContain("already shows this as PC-down");
  });

  it("adds it when no PC alarm shows, and adds another topic beside the alarm", () => {
    queue({});
    watch([]);
    expect(run("ask.mjs", item("Start the PC")).code).toBe(0);
    queue({});
    watch([down]);
    const r = run("ask.mjs", JSON.stringify({ kind: "run", id: "R-gem", title: "Sign in to Gemini on the PC", what: "Run gemini and sign in.", checked: "gemini 0.9 is installed" }));
    expect(r.code, r.out).toBe(0);
  });

  it("refuses the same title as any alarm", () => {
    queue({});
    watch([{ id: "W-eng2", title: "eng2 silent 45 min: check its window", what: "…" }]);
    expect(run("ask.mjs", item("eng2 silent 45 min: check its window")).out).toContain("already shows this as W-eng2");
  });
});

describe("5. a title that's only a code name (ringmaster ask), and no ? in a merge's done line", () => {
  const decide = (title: string) => JSON.stringify({ id: "D-T290m", title, q: "Merge the Mac groundwork?", newBecause: "a new branch", noBranch: "a fixture: the title check only" });
  it("refuses a code name: under 3 words and a bare number, codes and Merge gone", () => {
    for (const t of ["Mac 5?", "Mac groundwork 2?", "Merge: Mac groundwork 2 (T290)?", "T290 · D-T290m: Mac 5"]) {
      queue({});
      const r = run("ask.mjs", decide(t));
      expect(r.code, t).toBe(1);
      expect(r.out, t).toContain(`D-T290m not added: its title, "${t}", is a code name`);
    }
  });
  it("adds short titles that name the work, and longer ones with a number", () => {
    for (const t of ["Split order", "Compact cards", "Merge: notifications (T59)", "Bench background", "Merge: the rim (T5)",
      "Merge: the Mac groundwork builds on the PC (T290)?", "Mac 5: sign-in works offline?", "Merge T290?"]) {
      queue({});
      const r = run("ask.mjs", decide(t));
      expect(r.code, `${t}\n${r.out}`).toBe(0);
    }
  });
  it("a trailing ? doesn't reach the done line or the merge message's title", async () => {
    const { doneLine, plainTitle } = await import("../core/merge.mjs");
    expect(doneLine({ id: "D-T290m", title: "Merge: the Mac groundwork builds on the PC (T290)?" }, "feature/t290-mac", "eng4", undefined, "feature"))
      .toBe("The Mac groundwork builds on the PC (T290, D-T290m, eng4)");
    expect(plainTitle("Merge: sign-in works offline? (T291)")).toBe("sign-in works offline");
    expect(plainTitle("Does it hold??")).toBe("Does it hold");
  });
});
