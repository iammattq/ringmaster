// T202 (finding 4 of the v0.13.0 PM review): on a fresh session's first turn, an /ask question with an image (Q234)
// was sent back by the Stop guard for a stale board, and the PM's reply to that was saved as the answer. The PM had
// read the image, and Claude Code put its size note ("[Image: original …]") in the transcript as a user entry
// (isMeta), which the guard took for the turn's prompt: the /ask frame was gone, and every check ran.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { turnCalls, turnPrompt } from "../core/transcript.mjs";
import { data, dir, guard, read, write } from "./helpers/harness";

const FRAME = "Question from the designer. Answer it; don't act. If an action would follow, end with a one-line offer.\n\n";
const Q234 = "I still don't understand the metrics .. the pool count is increasing, but the metrics bar is way in the negative. Can you explain?\n\nImages: /p/attachments/a.jpg";
const ANSWER = "That bar isn't measuring whether your pools are growing: it shows light made minus light wanted.";

/** A fresh session's transcript as Claude Code wrote 56bf3d1e's: its header lines, the question, the session's
 *  attachments, the PM reading the image (the size note after it), then the answer. */
function firstTurn(prompt: string) {
  const f = path.join(dir, "first.jsonl");
  const lines = [
    { type: "last-prompt" }, { type: "custom-title" }, { type: "permission-mode" },
    { type: "attachment", attachment: { type: "session_context" } },
    { type: "user", message: { role: "user", content: prompt } },
    { type: "attachment", attachment: { type: "instructions" } },
    { type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", name: "Read", input: { file_path: "/p/attachments/a.jpg" } }] } },
    { type: "user", message: { role: "user", content: [{ type: "tool_result", content: [{ type: "image" }] }] } },
    { type: "user", isMeta: true, message: { role: "user", content: "[Image: original 1206x2287, displayed at 1055x2000. Multiply coordinates by 1.14 to map to original image.]" } },
    { type: "assistant", message: { role: "assistant", content: [{ type: "text", text: ANSWER }] } },
  ];
  fs.writeFileSync(f, lines.map(l => JSON.stringify(l)).join("\n") + "\n");
  return f;
}

describe("the /ask exemption on a fresh session's first turn (T202)", () => {
  it("sends nothing back, a board 26 minutes old included", () => {
    write(data("team-status.json"), { updated: new Date(Date.now() - 26 * 60_000).toISOString(), people: [{ who: "eng1", now: "T1: x" }], done: [] });
    const f = firstTurn(FRAME + Q234);
    expect(turnPrompt(f)).toBe(FRAME + Q234);
    expect(guard({ transcript_path: f, last_assistant_message: ANSWER, session_id: "s-new" })).toBe("");
    expect(read(data("team-status.json")).people).toEqual([{ who: "eng1", now: "T1: x" }]);
    // the same turn as a normal prompt still gets the board check: the harness refreshes the PM's line (T363)
    guard({ transcript_path: firstTurn("go"), last_assistant_message: ANSWER, session_id: "s-new" });
    expect(read(data("team-status.json")).people[0]).toMatchObject({ who: "PM", now: "Running: eng1 T1." });
  });

  it("a note isn't a prompt: the turn's calls run past a Stop hook's feedback to the prompt", () => {
    const f = path.join(dir, "fb.jsonl");
    const lines = [
      { message: { role: "user", content: "go" } },
      { message: { role: "assistant", content: [{ type: "tool_use", name: "Bash", input: { command: "ringmaster ask x" } }] } },
      { message: { role: "user", content: [{ type: "tool_result", content: "ok" }] } },
      { message: { role: "assistant", content: [{ type: "text", text: "Asked." }] } },
      { isMeta: true, message: { role: "user", content: "Stop hook feedback: PM guard: …" } },
      { message: { role: "assistant", content: [{ type: "text", text: "Done." }] } },
    ];
    fs.writeFileSync(f, lines.map(l => JSON.stringify(l)).join("\n") + "\n");
    expect(turnPrompt(f)).toBe("go");
    expect(turnCalls(f).map(c => c.input.command)).toEqual(["ringmaster ask x"]);
  });

  it("an api-request-blob mid-turn isn't a prompt: the turn's calls run past it to the prompt (T362)", () => {
    const f = path.join(dir, "blob.jsonl");
    const lines = [
      { type: "user", message: { role: "user", content: "go" } },
      { type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", name: "Bash", input: { command: "ringmaster ask x" } }] } },
      { type: "user", message: { role: "user", content: [{ type: "tool_result", content: "ok" }] } },
      { type: "api-request-blob", message: { role: "user", content: "Tool loaded." } },
      { type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", name: "Bash", input: { command: "ringmaster next take T1" } }] } },
    ];
    fs.writeFileSync(f, lines.map(l => JSON.stringify(l)).join("\n") + "\n");
    expect(turnPrompt(f)).toBe("go");
    expect(turnCalls(f).map(c => c.input.command)).toEqual(["ringmaster ask x", "ringmaster next take T1"]);
  });
});
