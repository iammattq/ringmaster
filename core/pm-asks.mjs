// The PM's asks left in chat (T101, from the PM review after v0.3.0): a turn that ends asking the designer something
// ("Should I…", "needs your go") without putting it on the queue. The Stop guard (core/pm-guard.mjs) uses both.

/** Phrases that ask the designer for something, from the PM's own lines in the reviews. T286 (v0.20.0 review) adds the
 *  offers and silent defaults it missed ("If you want that, add it to your To do list", "Two details go in unless you
 *  object"), each kept narrow against the PM's real lines that only describe: "if you want" only before what it offers
 *  (it, that, them…) or ending its sentence, not "add notes if you want, and press Next" nor "if you want them later";
 *  "your call" not "while it's your call" nor "needs your call on D312" (an item already filed); "let me know" not a
 *  member's ("eng3 will let me know"). T293 (v0.21.0 review): "if you object" beside "unless you object" ("Any of them can
 *  change if you object"), as narrow: the present tense only, not "if you objected". */
const ASK = new RegExp([
  String.raw`\b(should i|shall i|say if you want|(?:do you )?want me to|needs your (?:go|ok|okay|approval)|can you (?:send|run|check|confirm)`,
  String.raw`if you want (?:it|that|this|them|one|any of (?:these|those|them)|me to|a card)\b(?! later)`,
  String.raw`if you want(?=\s*[.?!](?:\s|$)|\s*$)`,
  String.raw`add (?:it|that|this|them|one) (?:to|on) your to[- ]?do`,
  String.raw`(?:unless|if) you object`,
  String.raw`(?<!\b(?:will|'ll|to|should|can|could|would|may|might|did|didn't|won't)\s)let me know`,
  String.raw`(?<!\b(?:while|once|when|until) it's\s)your call(?!\s+on\s+\W*[A-Z]+-?\w*\d))\b`,
].join("|"), "i");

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

/** The team's own words and what to say instead: `ringmaster ask` (core/ask.mjs) refuses a decide that uses one (T223,
 *  T596). playbook/pm/board.md's "Plain words" table lists the same rows, which test/t980-review-fixes.test.ts checks. */
export const INTERNAL = {
  "harness card": "a change to how I work", "H card": "a change to how I work", tier: "size", "look gate": "your look at the pictures",
  "decide item": "question", "Stop guard": "the check when I stop", doorbell: "the notice that wakes me", trust: "allowed",
  bypass: "skip", hook: "the check that runs before each of my commands", guard: "the check that runs before each of my commands",
  worktree: "the member's copy of the code",
};
