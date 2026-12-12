// @vitest-environment jsdom
// T446: a member compacting its conversation (the watchdog's "compacting") reads "Compacting its conversation" on its
// card, working, as a plain line: no Waiting for box. A real permission prompt still reads as one, waiting on you.
// T541: the card is the kanban's (StartedFace with its member: MemberLine), the old shape's AgentFace gone.
import { act, createElement } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { waitOf, waitsOf } from "../core/board/waiting.mjs";
import { agentOf, agentStatus, agentWord, AgentDetails, StartedFace } from "../board/src/ly1/faces";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const person = { who: "eng3", now: "T269 step 2: the bake", tree: "/w/eng3" } as any;
const watchOf = (state: string) => ({ people: { eng3: { state, lastSeen: null, alive: true } }, runs: [] });
const boardState = (state: string) => {
  const watch = watchOf(state);
  return { inbox: { eng3: { kind: "progress", text: "T269 step 1: the floor", at: new Date().toISOString() } }, watch, waiting: waitsOf([person], { watch }), progress: null, releases: null, next: [], silences: {} } as any;
};

describe("the wait (core/board/waiting.mjs)", () => {
  it("compacting is no wait; at a prompt is yours", () => {
    expect(waitOf({ person, w: watchOf("compacting").people.eng3 })).toBeNull();
    expect(waitOf({ person, w: watchOf("at a prompt").people.eng3 })).toEqual({ kind: "you", text: "A permission prompt in its window" });
  });
});

describe("the card", () => {
  let host: HTMLDivElement, root: Root;
  beforeEach(() => {
    window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {} })) as never;
    host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  });
  afterEach(async () => { await act(async () => { root.unmount(); }); host.remove(); });
  const card = (a: ReturnType<typeof agentOf>, s: object) => createElement(StartedFace, { t: { id: "T269", text: "the bake" }, chip: null, state: s as never, member: { a } });
  const render = async (el: ReturnType<typeof createElement>) => { await act(async () => { root.render(el); }); return host.textContent ?? ""; };

  it("compacting: a plain line, working, not waiting on you", async () => {
    const s = boardState("compacting"), a = agentOf(person, s, null);
    expect(a.waiting).toBe(false);
    expect(a.compacting).toBe(true);
    expect(agentStatus(a)).toBe("active");
    expect(agentWord(a)).toBe("Compacting its conversation");
    const text = await render(card(a, s));
    expect(host.querySelector('[data-status-line="compacting"]')?.textContent).toContain("eng3 · Compacting its conversation");
    expect(host.querySelector('[data-status-line="you"]')).toBeNull();
    expect(text).not.toContain("permission prompt");
    expect(await render(createElement(AgentDetails, { a }))).toContain("StatusCompacting its conversation");
  });

  it("at a prompt: Waiting for you, a permission prompt in its window", async () => {
    const s = boardState("at a prompt"), a = agentOf(person, s, null);
    expect(a.waiting).toBe(true);
    expect(a.compacting).toBe(false);
    expect(agentStatus(a)).toBe("you");
    await render(card(a, s));
    expect(host.querySelector('[data-status-line="compacting"]')).toBeNull();
    expect(host.querySelector('[data-status-line="you"]')?.textContent).toContain("At a permission prompt");
  });
});
