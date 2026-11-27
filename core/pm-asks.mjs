// The PM's asks left in chat (T101, from the PM review after v0.3.0): a turn that ends asking the designer something
// ("Should I…", "needs your go") without putting it on the queue. The Stop guard (core/pm-guard.mjs) uses both.

/** Phrases that ask the designer for something, from the PM's own lines in the review. ("Let me know" isn't one: the PM
 *  says it of members' reports far more than it asks the designer with it.) */
const ASK = /\b(should i|shall i|say if you want|(?:do you )?want me to|needs your (?:go|ok|okay|approval)|can you (?:send|run|check|confirm))\b/i;

/** The message without what it quotes: a fenced code block, a `>` block, or text in quotes (a member's question the PM passes on isn't the
 *  PM's ask). */
export function ownWords(text) {
  return String(text ?? "")
    .replace(/```[\s\S]*?```/g, " ")
    .split("\n").filter(l => !/^\s*>/.test(l)).join("\n")
    .replace(/"[^"\n]*"|\u201c[^\u201d\n]*\u201d|`[^`\n]*`/g, " ");
}

/** The ask phrase in a message's own words, as written; "" if none. */
export function askPhrase(text) {
  return ASK.exec(ownWords(text))?.[1] ?? "";
}

/** The doorbell's /ask frame (doorbell/hooks/ask.ts FRAME): a turn that answers the designer's question, where the guard
 *  allows nothing to be filed and an offer at the end is what the frame asks for. */
export const ASK_FRAME = "Question from the designer. Answer it; don't act.";

/** Whether a turn's tool calls (transcript.mjs turnCalls) put a decide or run item on the queue: `ringmaster ask`, or a
 *  write to decisions.json (a run item). */
export function filedThisTurn(calls) {
  return calls.some(({ name, input }) => {
    if (name === "Bash") {
      const c = String(input.command ?? "");
      return /\bringmaster\s+ask\b|(^|\/|\s)ask\.mjs\b/.test(c) || (/decisions\.json/.test(c) && /writeFileSync|writeJson|addRun|>\s*\S*decisions\.json/.test(c));
    }
    return (name === "Write" || name === "Edit") && /(^|\/)decisions\.json$/.test(String(input.file_path ?? ""));
  });
}

/** A turn to other news (T198), opening a sentence or a line: "Separately, …", "Meanwhile …", a bullet "- Unrelated: …". */
const OFF_TOPIC = /(?:^|[.!?]["'”)\]]?[ \t]+|\n)[ \t]*(?:[-*+][ \t]+)?[*_]{0,2}(separately|meanwhile|in other news|unrelated|on another note|also,[ \t]*unrelated)\b/i;

/** The phrase, as written, with which an /ask answer's own words turn to other news; "" if none. The designer, on Q249:
 *  "Please don't mix topics. One thing at a time." */
export function offTopic(answer) {
  return OFF_TOPIC.exec(ownWords(answer))?.[1] ?? "";
}
