// T628 item 5: on the phone the page turns text selection off (a hold on a button selected text on iOS), and a chat's
// words turn it back on: the question's own words, the PM's answer (its Markdown only: the option buttons beside it stay
// off) and a review's. The real selection and long-press checks are board/e2e/t628-capture.mjs's, on the PC.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const src = (f: string) => fs.readFileSync(path.resolve(__dirname, "../board/src", f), "utf8");

describe("chat text is selectable on the phone; controls aren't (T628)", () => {
  const thread = src("ly1/QuestionThread.tsx");
  it("the page keeps its select-none and its callout off", () => {
    const shape = src("ly1/shape/Shape.tsx");
    expect(shape).toContain("(narrow ? ' select-none' : '')");
    expect(shape).toContain("WebkitUserSelect: 'none', WebkitTouchCallout: 'none'");
  });
  it("TEXT turns selection and the copy menu back on; TEXT_MD only for the Markdown inside", () => {
    expect(thread).toContain("export const TEXT = 'select-text [-webkit-touch-callout:default]';");
    expect(thread).toContain("export const TEXT_MD = '[&_.md]:select-text [&_.md]:[-webkit-touch-callout:default]';");
  });
  it("the question's words, the PM's answer and a review carry it; nothing else in the thread does", () => {
    expect(thread).toContain("<p className={`type-body m-0 whitespace-pre-wrap text-[var(--color-text-default)] ${TEXT}`}>{m.text}</p>");
    expect(thread).toContain("<div data-streaming={m.waiting || undefined} className={TEXT_MD}><Answer");
    expect(thread).toContain("<div className={`border-l-2 border-[var(--color-border-default)] pl-sm ${TEXT}`}><Markdown text={r.answer.text} /></div>");
    expect(thread.match(/\$\{TEXT\}|\{TEXT_MD\}/g)).toHaveLength(3);
  });
});
