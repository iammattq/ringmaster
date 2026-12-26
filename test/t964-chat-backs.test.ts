// T964 (D-rev071): the PM told the designer twice that T936 had been sent back four times; it had counted safety rounds,
// and the log had none. The Stop check holds a send-back count in the PM's last message to the log, as `ringmaster ask` does.
import { describe, expect, it } from "vitest";
import { chatBacksRefusal } from "../core/back-count.mjs";
import { ASK_FRAME } from "../core/pm-asks.mjs";
import { data, dir, guard, write } from "./helpers/harness";

const at = (i: number) => `2026-12-24T01:${String(i).padStart(2, "0")}:00.000Z`;
type Event = Record<string, unknown>;
const started = (code: string, branch: string): Event => ({ kind: "launched", codes: [code], branch });
const back = (code: string, branch: string, why = "review", extra: Event = {}): Event => ({ kind: "back", code, branch, why, ...extra });
const log = (...events: Event[]) => write(data("metrics/events.jsonl"), events.map((e, i) => JSON.stringify({ at: at(i), ...e })).join("\n") + "\n");
const say = (last_assistant_message: string, extra: object = {}) => guard({ last_assistant_message, ...extra });
const T936 = "feature/t936-kept-back";

describe("a send-back count in the PM's last message", () => {
  it("is refused when the log has another number, naming it (the T936 message)", () => {
    log(started("T936", T936));
    const r = say("T936 has been sent back four times, so the next step is your call on D-T936.");
    expect(r).toContain(`T936 (${T936}): it says "sent back four times", but the log has 0 send-backs for this branch. Say 0`);
    expect(r).toContain("Safety review rounds aren't send-backs");
  });
  it("passes when right, on a second stop, and with no count or no card", () => {
    log(started("T936", T936), back("T936", T936), back("T936", T936, "checks"), back("T936", T936, "conflict", { notice: "rebase" }));
    for (const ok of ["T936 has been sent back twice.", "**T936 (kept questions):** two send-backs.", "I've sent T936 back to eng2 with one fix.", "It has been sent back nine times.", "All quiet."]) expect(say(ok), ok).toBe("");
    expect(say("T936 has been sent back once.")).toContain("(1 review, 1 checks). Say 2");
    expect(say("T936 has been sent back once.", { stop_hook_active: true })).toBe("");
  });
  it("is read in the forms the PM writes a card in", () => {
    log(started("T936", T936));
    for (const bad of ["**T936** has had one send-back.", "- **T936, kept questions:** sent back once for one defect.", "- **Kept questions (T936):** three send-backs.", "T936 (kept questions) has been sent back twice.", "| T936 | Kept | Reviewed after one send-back, checks green |", "T940 waits. T936 has already been sent back three times."])
      expect(say(bad), bad).toContain("Say 0");
  });
  it("is each card's own", () => {
    log(started("T936", T936), back("T936", T936), started("T940", "feature/t940-doc"), back("T940", "feature/t940-doc"), back("T940", "feature/t940-doc"));
    expect(say("T936 has been sent back once, and T940 has been sent back twice.")).toBe("");
    expect(say("T936 has been sent back once, and T940 has been sent back once.")).toContain('T940 (feature/t940-doc): it says "sent back once"');
    expect(say("It had one send-back, but T940 had two send-backs.")).toBe("");
  });
  it("may be one branch's or all of them together for a card worked on two", () => {
    log(started("T5", "t5-a"), back("T5", "t5-a"), back("T5", "t5-a"), started("T5", "t5-b"), back("T5", "t5-b"));
    for (const n of ["once", "twice", "three times"]) expect(say(`T5 has been sent back ${n}.`), n).toBe("");
    expect(say("T5 has been sent back four times.")).toContain("T5 (t5-b)");
  });
  it("isn't read in a quote, a correction, a plan or 'once more', nor for a card the log has no branch for", () => {
    log(started("T936", T936), started("T536", "t536-pipes"));
    for (const ok of [
      'The draft said "T936 has been sent back four times".',
      "I told you twice in chat that T936 had been sent back four times.",
      "The T536 reviewer is still running, so I'm holding this and will send it back to eng5 in one send-back.",
      "T936 works, but the review sent it back once more for small fixes.",
      "T15 has been sent back three times.",
    ]) expect(say(ok), ok).toBe("");
  });
  it("is refused in an answer to the designer's question too", () => {
    log(started("T936", T936));
    write(`${dir}/ask.jsonl`, JSON.stringify({ type: "user", timestamp: at(0), message: { role: "user", content: `${ASK_FRAME}\n\nHow is T936?` } }) + "\n");
    expect(say("T936 has been sent back four times.", { transcript_path: `${dir}/ask.jsonl` })).toContain("Say 0");
    expect(say("T936 is in review.", { transcript_path: `${dir}/ask.jsonl` })).toBe("");
  });
});

// The safety review's and the self-review's sentences, each held to one log.
describe("what a sentence says of a card's send-backs", () => {
  const T782 = ["review", "designer", "review", "designer", "review", "designer"].map(why => back("T782", "b782", why));
  const events = [
    started("T936", "b936"), started("T782", "b782"), ...T782, started("T940", "b940"), back("T940", "b940"), back("T940", "b940", "checks"),
    started("T5", "shared"), started("T6", "shared"), back("T5", "shared"), back("T5", "shared"), back("T5", "shared", "checks"), started("T667a", "b667"), back("T667a", "b667", "checks"),
    started("S42", "b42"), started("PR7", "b7"), back("PR7", "b7"),
  ].map((e, i) => ({ at: at(i), ...e }));

  it.each([
    // a count of one reason is that reason's, whatever else the sentence says; a zero too
    ["T782 has had six send-backs from review.", '"six send-backs from review", but the log has 3 send-backs for review on this branch, of 6 in all. Say 3'],
    ["T782 has had six send-backs from review, and the designer agrees.", "Say 3"],
    ["T782 has had six send-backs from review, checks green.", "Say 3"],
    ["T782 has been sent back six times by review.", "Say 3"],
    ["T782 has been sent back twice by the reviewer.", "Say 3"],
    ["T782 has had no review send-backs.", "Say 3"],
    ["T782 has had zero send-backs from review.", "Say 3"],
    ["T782 has had one checks send-back.", "Say 0"],
    ["T782 has had four send-backs for review and designer notes.", "Say 6"],
    ["T782 has been sent back six times, five review send-backs among them.", "Say 3"],
    ["T782 has had three review send-backs and two designer send-backs.", "for designer on this branch, of 6 in all. Say 3"],
    ["T5 has had two review send-backs, and T782 has had two review send-backs.", "T782 (b782)"],
    ["T782 has had three send-backs.", "(3 review, 3 designer). Say 6"],
    // a card's own on a branch it shares
    ["T6 has been sent back three times.", "Say 0"],
    ["T667a has been sent back twice.", "Say 1"],
    // a card with another prefix (safety review 4)
    ["S42 has been sent back four times.", "S42 (b42)"],
    ["- **S42, the small one:** sent back twice.", "Say 0"],
    ["PR7 has been sent back twice.", "Say 1"],
    ["PR7 has been sent back once, and S42 has been sent back once.", "S42 (b42)"],
    ["T936 has had one send-back to eng5.", "Say 0"],
    // a plan elsewhere in the sentence
    ["I will update the board, but T936 has been sent back four times.", "Say 0"],
    ["I'll ask you because T936 has been sent back four times.", "Say 0"],
    ["I'll hold T936; T936 has been sent back four times.", "Say 0"],
    ["T936 will wait, as it has been sent back four times.", "Say 0"],
    // other ways to say it
    ["T936 has now been sent back four times.", "Say 0"],
    ["T936 has since been sent back four times.", "Say 0"],
    ["T936 sent back four times.", "Say 0"],
    ["T936’s been sent back twice.", "Say 0"],
    // letters and digits that are no card
    ["T936, the UTF8 fix, has been sent back four times.", "Say 0"],
    ["T936 on the M2 has been sent back four times.", "Say 0"],
    ["T936 passed the GPT5 review after four send-backs.", "Say 0"],
    // near the wordings left alone below
    ["T936, which has been sent back four times, is in review.", "Say 0"],
    ["The next card, T936, has been sent back four times.", "Say 0"],
    ["The reviewer found that T936 has been sent back four times.", "Say 0"],
    ["T936 has been sent back four times, and today it goes to you.", "Say 0"],
  ])("refused: %s", (said, why) => expect(chatBacksRefusal(said, events)).toContain(why));

  it.each([
    "T782 has had three send-backs from review.",
    "T782 has had three send-backs from review, three from the designer.",
    "T782 has had three send-backs, all from review.",
    "T782 has had three reviewer send-backs.",
    "T782 has been sent back three times for review fixes.",
    "T782 has had six send-backs, three review send-backs among them.",
    "T782 has had six send-backs (three from review, three from the designer).",
    "T782 has had six send-backs for review and designer notes.",
    "T782 has had six review and designer send-backs.",
    "T782 has had no checks send-backs.",
    "T782 has had at least three review send-backs.",
    "T940 got two send-backs, one for review and one for checks.",
    "T6 has had no send-backs.",
    "T5 has been sent back three times.",
    "PR7 has been sent back once.",
    "S42 has had no send-backs, and PR7 has had one send-back.",
    // another card's
    "T936 merged and PR7's review passed after one send-back.",
    "PR7 merged and T940's review passed after two send-backs.",
    "Since T936 merged, only one card is stuck: two send-backs on T940.",
    "While T936 waits, the other news: two send-backs for T940.",
    "T936 is reviewed, with two send-backs on T940.",
    // a plan, the rule
    "T936 will be sent back once.",
    "I'm holding this and will send T936 back to eng5 in one send-back.",
    "T936 is in review, and three send-backs is the limit.",
    "T936 passed review; after three send-backs I would bring it to you.",
    // some of them, or a stretch (self-review)
    "T782 has had three send-backs that count toward the limit; yours don't.",
    "T782 has had three counting send-backs.",
    "T782 has had three non-designer send-backs.",
    "T782 has had one send-back today.",
    "T782 was sent back once this morning.",
    "T782 has had one review send-back today.",
    "T782 has had one send-back before the rebase and five after.",
    "T782 had two send-backs when I wrote that; now it has six.",
    // about send-backs, not its own
    "T936 passed review, so one send-back no longer moves edits.",
    "T936: two send-backs no longer count as one.",
    "T936 fixes a bug where it was sent back twice.",
    "The T936 reviewer found that one send-back is logged twice.",
    // another thing's, or several cards'
    "T936 passed, and the review of the next card passed after two send-backs.",
    "T936 replaces the old one, which has been sent back twice.",
    "T936 is reviewed; its sibling took three send-backs.",
    "T936 passed review, better than the two send-backs we averaged.",
    "T940 and PR7 had three send-backs between them.",
    // not yet
    "T936 is in review and may get one send-back.",
    "T936 has one pending send-back queued for eng3.",
  ])("left alone: %s", said => expect(chatBacksRefusal(said, events)).toBe(""));

  it("one send-back of a branch with two cards is each one's (safety review 3)", () => {
    const both = [started("T7", "pair"), started("T8", "pair"), back("T7", "pair"), back("T8", "pair")].map((e, i) => ({ at: at(i < 2 ? i : 2), ...e }));
    for (const code of ["T7", "T8"]) {
      expect(chatBacksRefusal(`${code} has been sent back once.`, both), code).toBe("");
      expect(chatBacksRefusal(`${code} has had no send-backs.`, both), code).toContain("Say 1");
    }
  });
});
