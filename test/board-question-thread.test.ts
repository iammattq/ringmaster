// T230: a question's thread as a chat (board/src/ly1/QuestionThread.tsx), as markup: the order and the sides, the
// waiting and archived states, and the reply box's send. The box itself, the scroll and the phone's keyboard run in a
// real browser: board/e2e/t230-capture.mjs, on the PC.
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { follows, messagesOf, QuestionThread, sendResponse, when } from "../board/src/ly1/QuestionThread";
import { QuestionActions } from "../board/src/ly1/QuestionActions";
import fixture from "../board/e2e/t230-questions.json";

const qs = fixture.questions as any[];
const byId = (id: string) => qs.find(q => q.id === id)!;
const noop = () => {};
const thread = (q: object) => renderToStaticMarkup(createElement(QuestionThread, { q: q as any }));
const foot = (q: object) => renderToStaticMarkup(createElement(QuestionActions, {
  q: q as any, onOpenIdea: noop, archive: noop, unarchive: noop, dismiss: noop, makeIdea: noop, makeTask: noop, respond: async () => true,
}));
/** Each message's side and its id, in the order drawn. */
const sides = (h: string) => [...h.matchAll(/data-message="(you|pm)" data-message-id="([^"]+)"/g)].map(m => `${m[1]}:${m[2]}`);
const buttons = (h: string) => [...h.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map(m => m[1]!.replace(/<[^>]+>/g, ""));
const box = (h: string) => /<textarea[^>]*aria-label="Response"[^>]*>/.exec(h)?.[0];

describe("the thread's order and sides (T230)", () => {
  it("a three-turn thread: the designer's on the right, the PM's on the left, oldest first", () => {
    expect(messagesOf(byId("Q32")).map(m => `${m.from}:${m.key}`)).toEqual([
      "you:Q32", "pm:Q32-answer", "you:Q33", "pm:Q33-answer", "you:Q34", "pm:Q34-answer"]);
    const h = thread(byId("Q32"));
    expect(sides(h)).toEqual(["you:Q32", "pm:Q32-answer", "you:Q33", "pm:Q33-answer", "you:Q34", "pm:Q34-answer"]);
    // the designer's: a bubble pushed right, in the tinted surface; the PM's: full width under "PM", as Markdown
    expect(h).toMatch(/class="ml-auto[^"]*" data-message="you"/);
    expect(h).toContain("bg-[color-mix(in_srgb,var(--color-primary)_14%,var(--color-surface-elevated))]");
    expect(h.match(/<span class="font-medium">PM<\/span>/g)).toHaveLength(3);
    expect(h).toContain("<strong>The upload</strong>");
  });
  it("each message carries its time", () => {
    const h = thread(byId("Q31"));
    expect([...h.matchAll(/<time dateTime="([^"]+)"/g)].map(m => m[1])).toEqual([byId("Q31").at, byId("Q31").answer.at]);
  });
  it("a time reads as the clock today and with its day before", () => {
    const now = new Date(2026, 0, 15, 15, 0);
    expect(when(new Date(2026, 0, 15, 14, 3).toISOString(), now)).not.toContain("·");
    expect(when(new Date(2026, 0, 14, 14, 3).toISOString(), now)).toMatch(/^(14 Jan|Jan 14) · /); // day() is "22 Nov" in a browser; Node's ICU may order it the other way
    expect(when("")).toBe("");
  });
  it("a message's images are in its bubble", () => {
    const h = thread({ ...byId("Q31"), images: ["attachments/a.png"] });
    expect(h).toMatch(/data-message="you"[^]*aria-label="Images"[^]*data-message="pm"/);
  });
});

describe("the waiting and archived states (T230)", () => {
  it("a question still waiting: the question, then the thinking mark on the PM's side", () => {
    const h = thread(byId("Q30"));
    expect(sides(h)).toEqual(["you:Q30", "pm:Q30-waiting"]);
    expect(h).toContain("data-thread-waiting");
    expect(h).toContain("Waiting for the PM");
    expect(h).toContain('data-thinking');
  });
  it("a response waiting: the thread, then the waiting mark; Archive and Dismiss, the box off", () => {
    const q = byId("Q35");
    expect(sides(thread(q)).at(-1)).toBe("pm:Q36-waiting");
    const f = foot(q);
    expect(buttons(f)).toEqual(["Archive", "Dismiss", ""]);
    expect(box(f)).toContain('disabled=""');
    expect(box(f)).toContain('placeholder="Waiting for the PM…"');
  });
  it("answered: Make an idea, Make a task, Archive, Dismiss, and the reply box under them, ready", () => {
    const f = foot(byId("Q32"));
    // the reply box's Add image (T680), as the new-chat box's; gone while the box is off (above)
    expect(buttons(f)).toEqual(["Save for later", "Make a task", "Make a study", "Archive", "Dismiss", "", "Add image"]);
    expect(f).toMatch(/data-question-actions="answered"[^]*<textarea/);
    expect(box(f)).not.toContain("disabled");
    expect(f).toContain('aria-label="Send"');
  });
  it("while the idea is being written: Writing…, the box off", () => {
    const f = foot({ ...byId("Q31"), writing: "t" });
    expect(box(f)).toContain('disabled=""');
  });
  it("made into an idea: the link, no box", () => {
    const f = foot({ ...byId("Q31"), idea: "T80", unarchived: "t" });
    expect(box(f)).toBeUndefined();
    expect(f).toContain("Made into");
  });
  it("archived: the thread as a chat, read only: Unarchive, no box", () => {
    const q = byId("Q37");
    expect(sides(thread(q))).toEqual(["you:Q37", "pm:Q37-answer", "you:Q38", "pm:Q38-answer"]);
    const f = foot(q);
    expect(buttons(f)).toEqual(["Unarchive"]);
    expect(box(f)).toBeUndefined();
  });
});

describe("the box's send (T230)", () => {
  const run = (start: string, went: boolean) => {
    let text = start;
    const set = (f: (t: string) => string) => { text = f(text); };
    const respond = vi.fn(async () => went);
    const sending: boolean[] = [];
    const sent = sendResponse(start, respond, set, on => { sending.push(on); });
    return { sent, respond, sending, get text() { return text; }, set };
  };
  it("sends the trimmed text and empties the box", async () => {
    const r = run("  and on the phone?  ", true);
    expect(r.sent).toBe(true);
    expect(r.respond).toHaveBeenCalledWith("and on the phone?");
    await Promise.resolve(); await Promise.resolve();
    expect(r.text).toBe("");
  });
  it("a response the network lost comes back into the box", async () => {
    const r = run("and on the phone?", false);
    await Promise.resolve(); await Promise.resolve();
    expect(r.text).toBe("and on the phone?");
  });
  it("the box goes off on send and stays off while the board catches up, so a second send can't slip through", async () => {
    const r = run("and on the phone?", true);
    expect(r.sending).toEqual([true]);
    await Promise.resolve(); await Promise.resolve();
    expect(r.sending).toEqual([true]);
  });
  it("a lost send turns the box back on with the text in it", async () => {
    const r = run("and on the phone?", false);
    await Promise.resolve(); await Promise.resolve();
    expect(r.sending).toEqual([true, false]);
    expect(r.text).toBe("and on the phone?");
  });
  it("sends nothing empty or over 2,000 characters", () => {
    expect(run("   ", true).respond).not.toHaveBeenCalled();
    expect(run("x".repeat(2001), true).respond).not.toHaveBeenCalled();
  });
});

describe("following the newest message (T230)", () => {
  const q = (thread: object[]) => ({ id: "Q1", at: "2026-01-14T14:00:00Z", text: "Why?", answer: { at: "2026-01-14T14:05:00Z", text: "Because." }, thread });
  const turn = { id: "Q2", at: "2026-01-14T14:10:00Z", text: "And on the phone?" };
  it("an answer arriving while the reader is further up leaves them where they are", () => {
    const answered = messagesOf(q([{ ...turn, answer: { at: "2026-01-14T14:12:00Z", text: "Same." } }]) as any);
    expect(follows(false, answered)).toBe(false);
    expect(follows(true, answered)).toBe(true);
  });
  it("the designer's own response brings the newest into view even from further up", () => {
    const sent = messagesOf(q([turn]) as any);
    expect(sent.at(-1)?.waiting).toBe(true);
    expect(follows(false, sent)).toBe(true);
  });
});
