// T116: a held card shows the cards it waits for: each one's state from the board's state (board/src/ly1/waitingFor.ts),
// and the "Waiting for" line on the Queued card as markup. The CLI half (`next hold … --after`) is in harness.test.ts.
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { describe, expect, it } from "vitest";
import { afterOf, allMerged, waitingFor, waitWord } from "../board/src/ly1/waitingFor";
import { TicketFace } from "../board/src/ly1/faces";

const state = {
  next: [{ id: "T30", at: "t", text: "a" }, { id: "T31", at: "t", text: "b", hold: { reason: "x", at: "t" } }],
  work: { done: ["Fix: the mixer (T12, D40)", "Note mentioning T13 in passing"] },
  progress: {
    stages: {
      T30: { stage: "queued" as const }, T31: { stage: "briefed" as const },
      T87: { stage: "building" as const, who: "eng2", step: 1, steps: 3 },
      T88: { stage: "review" as const, who: "eng3" }, T89: { stage: "you" as const, who: "eng4" },
      T90: { stage: "merged" as const, who: "eng1" },
      T93: { stage: "checks" as const, who: "eng6", checks: { state: "running" as const, failed: [], pending: ["Test suite"] } },
      T91: { stage: "briefed" as const },
      T92: { stage: "briefed" as const, who: "eng5" },
    },
    started: [{ id: "T93", text: "", at: "t" }, { id: "T87", text: "", at: "t" }, { id: "T88", text: "", at: "t" }, { id: "T89", text: "", at: "t" }, { id: "T91", text: "", at: "t" }],
    members: { eng5: ["T92"] },
  },
};

describe("each card's state (waitingFor)", () => {
  it("in checks while its PR's checks run (T494)", () => {
    expect(waitingFor(["T93"], state)).toEqual([{ id: "T93", state: "checks", who: "eng6" }]);
    expect(waitingFor(["T93"], state).map(waitWord)).toEqual(["in checks"]);
  });
  it("queued or held on the queue; in progress with its member; in review (Review or For you); merged", () => {
    expect(waitingFor(["T30", "T31", "T87", "T88", "T89", "T90"], state)).toEqual([
      { id: "T30", state: "queued" }, { id: "T31", state: "held" },
      { id: "T87", state: "progress", who: "eng2" }, { id: "T88", state: "review", who: "eng3" },
      { id: "T89", state: "review", who: "eng4" }, { id: "T90", state: "merged" },
    ]);
  });
  it("a started card nobody carries is in progress; a carried one not taken is too", () => {
    expect(waitingFor(["T91", "T92"], state)).toEqual([{ id: "T91", state: "progress" }, { id: "T92", state: "progress", who: "eng5" }]);
  });
  it("finished: off every live list (a merge the page doesn't read, a closed card); a done line naming it changes nothing (T131)", () => {
    expect(waitingFor(["T12", "T13", "T404"], state).map(w => w.state)).toEqual(["merged", "merged", "merged"]);
    const closed = { ...state, progress: { ...state.progress, started: [] } };
    expect(waitingFor(["T87"], closed)[0]!.state).toBe("merged");
  });
  it("says each state plainly, the member beside in progress", () => {
    expect(waitingFor(["T87", "T88", "T30", "T31", "T90"], state).map(waitWord)).toEqual(["in progress · eng2", "in review", "queued", "held", "merged"]);
  });
  it("all merged only when every one is", () => {
    expect(allMerged(waitingFor(["T90", "T12"], state))).toBe(true);
    expect(allMerged(waitingFor(["T90", "T87"], state))).toBe(false);
    expect(allMerged([])).toBe(false);
  });
  it("a hold's cards: its after, else an automatic hold's one card, else none", () => {
    expect(afterOf({ reason: "x", at: "t", after: ["T87", "T90"] })).toEqual(["T87", "T90"]);
    expect(afterOf({ reason: "after T87, same a.ts", at: "t", auto: { after: "T87", why: "touches" } })).toEqual(["T87"]);
    expect(afterOf({ reason: "x", at: "t" })).toEqual([]);
    expect(afterOf(undefined)).toEqual([]);
  });
});

describe("the Queued card's held box (T116, T147)", () => {
  const card = (hold: object | undefined, opener = (id: string) => (id === "T87" || id === "T30" ? () => {} : undefined)) => {
    const t = { id: "T40", at: "2026-11-24T12:00:00Z", text: "after the others", ...(hold ? { hold } : {}) } as any;
    const after = afterOf(t.hold);
    return renderToStaticMarkup(createElement(TicketFace, { t, waits: after.length ? waitingFor(after, state) : undefined, onOpenCard: opener }));
  };
  it("one box: the label, the chips on their own row, then the reason; no \"Waiting:\" prefix", () => {
    const h = card({ reason: "after T87 and T90", at: "t", after: ["T87", "T90"] });
    expect(h).toMatch(/<div class="held" data-hold-box=""><p class="held-label flag waiting" data-hold-label="">Waiting for<\/p><div class="waits" data-waits="">.*<\/div><p class="held-reason" data-reason="">after T87 and T90<\/p><\/div>/);
    expect(h).not.toContain("Waiting:");
    expect(h).not.toContain('class="line"');
  });
  it("one on the board is a button, a merged one isn't and has its check", () => {
    const h = card({ reason: "after T87 and T90", at: "t", after: ["T87", "T90"] });
    expect(h).toMatch(/<button type="button" class="wait" data-state="progress" aria-label="T87: in progress · eng2, open it">.*?T87<\/span> in progress · eng2<\/button>/);
    expect(h).toMatch(/<span class="wait" data-state="merged" aria-label="T90: merged"><svg[^>]*>.*?<\/svg><span class="code">T90<\/span> merged<\/span>/);
  });
  it("a card no longer on the board (no opener) is plain text", () => {
    const h = card({ reason: "after T88", at: "t", after: ["T88"] });
    expect(h).toContain('<span class="wait" data-state="review" aria-label="T88: in review">');
    expect(h).not.toContain("<button");
  });
  it("one waiting on a queued card links to it", () => {
    expect(card({ reason: "after T30", at: "t", after: ["T30"] })).toContain('aria-label="T30: queued, open it"');
  });
  it("all merged: Waiting for, one all merged chip with its check, then the reason", () => {
    const h = card({ reason: "after T90 and T12", at: "t", after: ["T90", "T12"] });
    expect(h).toMatch(/Waiting for<\/p><div class="waits" data-waits="merged"><span class="wait" data-state="merged"><svg[^>]*>.*?<\/svg>all merged<\/span><\/div><p class="held-reason" data-reason="">after T90 and T12<\/p>/);
    expect(h).not.toContain("<button");
  });
  it("an old hold with no after: the box, Waiting, the reason alone", () => {
    const h = card({ reason: "waits on the designer", at: "t" });
    expect(h).toContain('<div class="held" data-hold-box=""><p class="held-label flag waiting" data-hold-label="">Waiting</p><p class="held-reason" data-reason="">waits on the designer</p></div>');
    expect(h).not.toContain("data-waits");
  });
  it("not held: no box, Next up as before", () => {
    const h = card(undefined);
    expect(h).not.toContain("data-hold-box");
    expect(h).toContain('<p class="line">Next up</p>');
  });
});
