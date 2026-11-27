// T198: an /ask answer stays on the question. The Stop guard sends an answer back once when its own words turn to other
// news ("Separately, …"); the designer, on Q249: "Please don't mix topics. One thing at a time."
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { offTopic } from "../core/pm-asks.mjs";
import { dir, guard } from "./helpers/harness";

const FRAME = "Question from the designer. Answer it; don't act. If an action would follow, end with a one-line offer.\n\n";
const QUESTION = "Yesterday we scheduled a benchmark to run on the pc. Was that completed?";
const SEPARATELY = "Separately, the review of the Codex harness (T195) came back as a send back. A member can get around the 3-run limit and the wait for your pick in a few easy ways. For example, they can give a made-up card number, which gets a fresh budget, or start several runs at once. All the fixes are small.";
/** Q249's answer as the PM gave it (question-answers.json), its Separately paragraph cut out by `cut`. */
const q249 = (cut = false) => [
  "Yes, the PC benchmark finished. The one set for 3 a.m. on the laptop didn't.",
  "- **The PC benchmark ran.** This is fable's battery work for light-game (T18). It ran on the PC last night at 10:13 PM, took about 28 minutes and finished cleanly.\n- **The 3 a.m. laptop benchmark failed.** It's the follow-up the light-game PM scheduled to measure the same thing on the laptop. It started at 3:00 AM and stopped after about 3 minutes, because the game page didn't load within 30 seconds on the fourth scene. Only three of the seven scenes have results: mid, late and fresh. The other four have none (buildings, tierlit, finale and repair).",
  "The light-game PM's handoff note still plans to bring the laptop results into T18. With only three scenes measured, that comparison has gaps. I can't tell from here whether it has noticed the failure.",
  ...(cut ? [] : [SEPARATELY]),
  "Want me to tell the light-game PM the laptop benchmark needs a rerun?",
].join("\n\n");

/** A transcript whose turn starts with `prompt` and ends with the PM saying `said`. */
function turn(prompt: string, said: string) {
  const f = path.join(dir, "topic.jsonl");
  const lines = [
    { message: { role: "user", content: prompt } },
    { message: { role: "assistant", content: [{ type: "tool_use", name: "Bash", input: { command: "cat private/next.json" } }] } },
    { message: { role: "user", content: [{ type: "tool_result", content: "[]" }] } },
    { message: { role: "assistant", content: [{ type: "text", text: said }] } },
  ];
  fs.writeFileSync(f, lines.map(l => JSON.stringify(l)).join("\n") + "\n");
  return f;
}

describe("offTopic (T198)", () => {
  it("finds a turn to other news opening a sentence or a line, as written", () => {
    expect(offTopic(q249())).toBe("Separately");
    expect(offTopic("Yes, it ran. Meanwhile eng3 merged T90.")).toBe("Meanwhile");
    expect(offTopic("Yes.\nIn other news, the board moved.")).toBe("In other news");
    expect(offTopic("Yes.\n- Unrelated: T90 merged.")).toBe("Unrelated");
    expect(offTopic("Yes. **On another note**, T90 merged.")).toBe("On another note");
    expect(offTopic("Yes, it ran! Also, unrelated: T90 merged.")).toBe("Also, unrelated");
  });

  it("passes an answer on the question, a phrase mid-sentence, and a quoted one", () => {
    expect(offTopic(q249(true))).toBe("");
    expect(offTopic("The two runs were scored separately, and meanwhile the PC idled.")).toBe("");
    expect(offTopic('eng3 wrote "Separately, T90 is done." in its report.')).toBe("");
    expect(offTopic("eng3 wrote:\n> Separately, T90 is done.\nThat's about this benchmark.")).toBe("");
    expect(offTopic("eng3 wrote:\n```\nMeanwhile T90 merged.\n```")).toBe("");
  });
});

describe("pm-guard on an /ask turn (T198)", () => {
  it("sends Q249's answer back once for its Separately paragraph; the answer with it cut passes", () => {
    const f = turn(FRAME + QUESTION, q249());
    expect(guard({ transcript_path: f })).toBe(`PM guard: Your answer brings in "Separately", which the question didn't ask about. Answer only the question; that news goes in its own update on your next turn.`);
    // last_assistant_message is read first
    expect(guard({ transcript_path: f, last_assistant_message: q249(true) })).toBe("");
    expect(guard({ transcript_path: turn(FRAME + QUESTION, q249(true)) })).toBe("");
    // one send-back: the second stop ends the turn
    expect(guard({ transcript_path: f, stop_hook_active: true })).toBe("");
  });

  it("passes a quoted Separately, and a follow-up or Assess answer on its question", () => {
    expect(guard({ transcript_path: turn(FRAME + QUESTION, 'eng3\'s report says "Separately, the PC idled." The benchmark ran.') })).toBe("");
    const follow = `Follow-up on Q249. The thread so far, oldest first:\n\nQ249, the designer asked: ${QUESTION}\nYour answer: ${q249(true)}\n\nThe designer now responds: rerun it tonight?`;
    expect(guard({ transcript_path: turn(FRAME + follow, "Yes: T18's laptop run can go at 3 a.m. again.") })).toBe("");
    expect(guard({ transcript_path: turn(FRAME + "Assess T40: a dark board.", "T40 is a day's work.") })).toBe("");
  });

  it("leaves a normal turn as it was: the phrase isn't checked there", () => {
    // its other checks run as before (the closing offer is an ask left in chat), and the topic isn't one of them
    const g = guard({ transcript_path: turn("go", q249()) });
    expect(g).toMatch(/You wrote "Want me to"/);
    expect(g).not.toContain("brings in");
    expect(guard({ last_assistant_message: "Separately, T90 merged." })).toBe("");
  });
});
