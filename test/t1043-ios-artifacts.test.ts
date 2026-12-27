// @vitest-environment jsdom
// T1043: what an idea has to answer says the same in the app and on the web board: its studies with their buttons, its build
// guide with its cards, what is being made, what is new to read, what waits in For you, and what a search finds. ios/RingmasterTests/idea-artifacts.json
// has made-up boards and what the web says of each: this reads it off the web's own components, and ArtifactTests.swift reads
// it off the app's rules. After a change to the words here, IDEA_ARTIFACTS_OUT=<file> writes the file anew.
import { readFileSync, writeFileSync } from "node:fs";
import { act, createElement } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { plainText } from "../board/src/mdBlocks";
import { BuildGuide } from "../board/src/ly1/shape/BuildGuide";
import { ShapeContext, type ShapeValue } from "../board/src/ly1/shape/context";
import { answerWaits } from "../board/src/stack/waiting";
import { newestEnded, Making } from "../board/src/ly1/shape/Making";
import { AnswerList } from "../board/src/ly1/shape/StudyAnswers";
import { find, searchable } from "../core/board/find.mjs";
import { guidesOf, guideText } from "../core/board/guide.mjs";
import { chatUnread, unreadChats } from "../core/board/unread.mjs";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const file = "ios/RingmasterTests/idea-artifacts.json", { cases } = JSON.parse(readFileSync(file, "utf8")) as { cases: Any[] };

let host: HTMLDivElement, root: Root;
beforeEach(() => {
  Object.assign(globalThis, { ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } });
  Element.prototype.scrollIntoView = () => {};
  host = document.createElement("div"); document.body.append(host); root = createRoot(host); localStorage.clear();
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

const text = (el: Element | null | undefined, sel: string) => el?.querySelector(sel)?.textContent ?? "";
const buttons = (el: Element) => [...(el.querySelector(".study-acts")?.children ?? [])].map(b => b.textContent);
const guide = (el: Element | null) => el && ({
  title: text(el, ".study-name"), stands: text(el, "[data-guide-stands] strong"), build: text(el, "[data-guide-build]"),
  cards: [...el.querySelectorAll("[data-guide-cards] > *")].map(x => x.getAttribute("title")), buttons: buttons(el),
});

/** What the web says of one of a case's ideas. */
async function says(c: Any, idea: Any) {
  const state = { project: { name: "Trailhead" }, todo: [], ...c }, q = c.questions.find((x: Any) => x.id === idea.id);
  const show = (el: Any) => act(async () => root.render(createElement(ShapeContext.Provider, { value: { state, m: {}, open() {} } as unknown as ShapeValue }, el)));
  await show(createElement(AnswerList, { idea, q, key: "list" }));
  const head = host.querySelector("[data-answer-toggle]");
  if (head?.getAttribute("aria-expanded") === "false") await act(async () => (head as HTMLElement).click());
  const list = head && {
    has: text(head, "strong"), waits: text(head, ".answer-waits"), guide: guide(host.querySelector("[data-build-guide]")),
    studies: [...host.querySelectorAll("[data-prototype-card]")].map(el => ({
      name: (el as HTMLElement).dataset.prototypeCard, title: text(el, ".study-name"), url: el.querySelector("[data-study-open]")?.getAttribute("href") ?? null,
      stands: text(el, ".study-stands strong"), because: text(el, ".study-stands span"),
      lines: ["[data-made-note]", "[data-made-kind]", "[data-proto-build]", "[data-verdict-locked]"].map(s => text(el, s)).filter(Boolean), buttons: buttons(el),
    })),
  };
  const inChat = [];
  for (const g of guidesOf(q)) {
    await show(createElement(BuildGuide, { idea, q, on: g.on, key: g.on }));
    const { title: _t, ...is } = guide(host.querySelector("[data-build-guide]")) ?? { title: "" };
    inChat.push({ on: g.on, words: guideText([q, ...(q.thread ?? [])].find((t: Any) => t.id === g.on).answer), ...("stands" in is ? is : { discarded: text(host, "[data-guide-discarded]") }) });
  }
  await show(createElement(Making, { q, stop: async () => ({ ok: true }), key: "making" }));
  const making = [...host.querySelectorAll("[data-making]")].map(el => ({ id: (el as HTMLElement).dataset.making, stands: text(el, "strong"), title: text(el, ".making-title"), waits: text(el, "[data-making-full]") }));
  const answered = (q?.work ?? []).filter((r: Any) => (r.state === "done" || r.state === "stopped") && newestEnded(q, r)).map((r: Any) => r.id);
  return { list, guides: inChat, making, answered };
}
/** What a search finds, as its row's line has it. */
const found = (c: Any, words: string) => Object.fromEntries([...find(searchable(c, plainText), words)].map(([id, hit]) => [id, !hit ? { words: null, line: null }
  : { words: hit.kind === "task" ? `Task ${hit.id}` : hit.kind === "study" ? `Study · ${hit.title}` : `${hit.who === "you" ? "You" : "Answer"}: ${hit.before}${hit.match}${hit.after}`, line: hit.kind === "message" ? hit.key : null }]));

it("the web board says of these ideas what the app is held to", async () => {
  const now = [];
  for (const { says: _s, unread: _u, waits: _w, ...given } of cases) {
    // the server marks each idea (core/board/ideas.mjs)
    const c = { ...given, ideas: given.ideas.map(({ unread: _, ...i }: Any) => ({ ...i, ...(chatUnread(given.questions.find((q: Any) => q.id === i.id), i.state !== "active" && !i.aside) ? { unread: true } : {}) })) };
    const ideas: Any = {};
    for (const idea of c.ideas) ideas[idea.id] = await says(c, idea);
    now.push({ ...c, says: ideas, unread: unreadChats(c).map(u => u.id), waits: c.questions.filter(answerWaits).map((q: Any) => q.id), ...(c.finds ? { finds: c.finds.map(({ words }: Any) => ({ words, ideas: found(c, words) })) } : {}) });
  }
  if (process.env.IDEA_ARTIFACTS_OUT) writeFileSync(process.env.IDEA_ARTIFACTS_OUT, `{\n  "cases": [\n${now.map(c => "    " + JSON.stringify(c)).join(",\n")}\n  ]\n}\n`);
  else expect(now).toEqual(cases);
});
