// T140: the thinking mark (board/src/ly1/ThinkingMark.tsx): the ring's three arcs shrink to dots, turn, collapse into a
// small burst of rays, and the rays draw back into the ring; it stands before the words wherever the board waits on the
// PM, and only while it waits. Reduce Motion: the still ring. The motion itself is checked in frames on the PC
// (board/e2e/t140-frames.mjs); this guards the markup, the five places and the CSS's parts.
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import { ThinkingMarkView } from "../board/src/ly1/ThinkingMark";
import { QuestionActions } from "../board/src/ly1/QuestionActions";
import { ReleaseActions } from "../board/src/Release";
import { releaseView } from "../board/src/release-lists";
import fx from "../board/e2e/fixture/releases.json";

const read = (p: string) => fs.readFileSync(new URL("../board/src/" + p, import.meta.url), "utf8");
const css = read("ly1/board.css");
const noop = () => {};
const marks = (h: string) => (h.match(/data-thinking/g) ?? []).length;
const render = (c: any, p: object) => renderToStaticMarkup(createElement(c, p));

describe("the thinking mark (T140)", () => {
  it("moving: one svg in the mark's family, hidden from screen readers: three arcs on the ring, six rays", () => {
    const h = render(ThinkingMarkView, { still: false });
    expect(h).toMatch(/^<svg class="ic think" data-thinking="moving" viewBox="0 0 16 16" aria-hidden="true">/);
    expect((h.match(/class="arc"/g) ?? []).length).toBe(3);
    expect((h.match(/class="ray"/g) ?? []).length).toBe(6);
    // each arc is one of the ring's: r 6.5, 84° wide, centred where the still ring's are (90°, 210°, 330°)
    expect((h.match(/A6\.5 6\.5 0 0 1/g) ?? []).length).toBe(3);
    for (const a of [90, 210, 330]) expect(h).toContain(`rotate(${a} 8 8)`);
  });
  it("Reduce Motion: the still ring, the Logo's circle and dashes, at the text's size", () => {
    const h = render(ThinkingMarkView, { still: true });
    expect(h).toBe('<svg class="ic rm-ring think" data-thinking="still" data-state="idle" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.5" pathLength="100"></circle></svg>');
  });
  it("the frame strip's copies (board/e2e/t140-frames.mjs) are the component's markup", () => {
    const frames = fs.readFileSync(new URL("../board/e2e/t140-frames.mjs", import.meta.url), "utf8");
    expect(frames).toContain(`export const MOVING = '${render(ThinkingMarkView, { still: false })}';`);
    expect(frames).toContain(`export const STILL = '${render(ThinkingMarkView, { still: true })}';`);
  });
  it("the still ring's stroke is the Logo's: the family's 1.5, non-scaling; only the moving mark takes 1.7 units", () => {
    // every rule that sets a .think stroke-width, and the selectors it reaches
    const rules = [...css.matchAll(/([^{}]*\.think[^{}]*)\{([^}]*)\}/g)].filter(m => /stroke-width/.test(m[2]!)).map(m => m[1]!.trim());
    expect(rules).toEqual([".rmb .think:not([data-thinking='still'])", ".rmb .think .ray"]);
    // the still variant draws no .ray, and drops non-scaling-stroke only in the moving one
    expect(render(ThinkingMarkView, { still: true })).not.toContain("ray");
    expect(css).toContain(".rmb .think:not([data-thinking='still']) * { vector-effect: none; }");
    expect(css).toMatch(/\.rmb \.ic \{[^}]*stroke-width: 1\.5;/);
    expect(css).toContain(".rmb .ic * { vector-effect: non-scaling-stroke; }");
  });
  it("its CSS: one loop of about 2.8 s on the board's easing, the parts keyframed, still under Reduce Motion", () => {
    expect(css).toMatch(/--rm-think: 2800ms/);
    for (const k of ["rm-think-arc", "rm-think-turn", "rm-think-in", "rm-think-ray"]) expect(css).toContain(`@keyframes ${k} `);
    expect(css).toMatch(/\.rmb \.think \.arc \{[^}]*animation: rm-think-arc var\(--rm-think\)[^}]*infinite/);
    expect(css).toContain("var(--rm-ease-spring-out)");
    // the reduced-motion rule already stops every animation on the board; the component draws the still ring itself
    expect(css).toMatch(/prefers-reduced-motion: reduce\) \{[\s\S]*?\.rmb \*, \.rmb \*::before, \.rmb \*::after \{ animation: none !important; \}/);
  });
});

describe("where the board waits on the PM (T140)", () => {
  const q = { id: "Q3", at: new Date().toISOString(), text: "why?" };
  // T541: Later's note card (Assessing…) and the Ask list's card (Waiting, Saving for later…) went with the old shape
  it("Make an idea's (and Make a task's, T251) Writing… has the mark; Make an idea doesn't", () => {
    const actions = (o: object) => render(QuestionActions, {
      q: { ...q, answer: { at: "t", text: "because" }, ...o }, onOpenIdea: noop, archive: noop, unarchive: noop, dismiss: noop, makeIdea: noop, makeTask: noop, respond: noop,
    });
    expect(actions({ writingTask: "t" })).toMatch(/data-make-task="writing"[^>]*>(<[^>]*>)*<svg class="ic think"[\s\S]*?<\/svg>Writing…/);
    expect(actions({ writing: "t" })).toMatch(/data-make-idea="writing"[^>]*>(<[^>]*>)*<svg class="ic think"[\s\S]*?<\/svg>Writing…/);
    expect(marks(actions({ writing: "t" }))).toBe(1);
    expect(marks(actions({}))).toBe(0);
  });
  it("Release: Releasing… (the dialog's, and Done's planned group's pill, T541) has the mark; Release and Released don't", () => {
    const v = releaseView((fx as any)["15"].releases)!;
    const actions = (phase: string) => render(ReleaseActions, { v, phase, onRelease: async () => true });
    expect(actions("releasing")).toMatch(/<svg class="ic think"[\s\S]*?<\/svg>Releasing v0\.4\.0… the PM is tagging it\./);
    expect(actions("releasing")).not.toContain("release-spinner");
    for (const p of ["ready", "released"]) expect(marks(actions(p))).toBe(0);
    // Done's pill (T636: pillOf): releasing is busy, and a busy pill draws the mark before its label (as Mac check does)
    const kanban = read("ly1/shape/Kanban.tsx");
    expect(kanban).toContain("if (releasing) return { status: 'releasing', label: 'releasing', busy: true };");
    expect(kanban).toContain("{pill.busy && <ThinkingMark />}{pill.label}");
  });
  it("the waiting question's dialog says Waiting for the PM, or Asking the PM (T444), beside the mark", () => {
    // the thread's chat draws it (T230: QuestionThread), for the first question and a response alike
    const board = read("ly1/Board.tsx");
    const dialog = board.slice(board.indexOf("const waitingDialog"), board.indexOf("</StatusCardDialog>", board.indexOf("const waitingDialog")));
    expect(dialog).toContain("<QuestionThread q={shownAnswer} data-question-waiting />");
    // the label is the PM's unless a card chat names its host (T453); while the asker's ask is open, Asking the PM (T444)
    // (T538 review 1: a model is named plainly, "Waiting for Opus…"; the PM and a host keep "Waiting for the …")
    const thread = read("ly1/QuestionThread.tsx");
    expect(thread).toContain("<ThinkingMark />{m.asking ? 'Asking the PM' : waitingFor(m.label)}</p>");
    expect(thread).toContain("export const waitingFor = (label = 'PM') => (/^(PM|Host)$/.test(label) ? `Waiting for the ${label}` : `Waiting for ${label}…`);");
  });
  it("Restart PM: the mark beside Waiting… / Waiting for the PM…, the spinner still for the restart's own steps", () => {
    const restart = read("ly1/RestartPm.tsx");
    expect(restart).toMatch(/\{view\?\.kind === 'running' \? <Loader2 aria-hidden size=\{14\} className="spin" \/> : <ThinkingMark \/>\}<span>\{text\}<\/span>/);
  });
  it("the old release spinner is gone", () => {
    expect(css).not.toContain("release-spinner");
  });
});
