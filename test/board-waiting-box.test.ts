// T187: an In progress card, and its dialog, show what the member waits on in the Queued card's held box (faces.tsx
// WaitBox): each kind's label, chip and reason; a silenced one says until when; the dialog's Silence actions; and the
// whole board draws the box on a waiting member's card in place of its old exception line.
import fs from "node:fs";
import path from "node:path";
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Wait } from "../core/types";

vi.mock("../board/node_modules/react-dom", async (orig) => ({ ...(await orig<object>()), createPortal: () => null }));

const root = path.join(import.meta.dirname, "..");
const fixture = JSON.parse(fs.readFileSync(path.join(root, "board/e2e/fixture/state.json"), "utf8"));
const noop = () => {};
const at = new Date(Date.now() - 20 * 60_000).toISOString();
const progress = { stages: { T184: { stage: "building", who: "eng2", step: 1, steps: 3 } }, started: [{ id: "T184", text: "", at }], members: { eng2: ["T184"] } };

let faces: typeof import("../board/src/ly1/faces"), board: typeof import("../board/src/ly1/Board"), silence: typeof import("../board/src/ly1/SilenceActions"), model: typeof import("../board/src/model");
beforeAll(async () => {
  Object.assign(globalThis, { window: globalThis, addEventListener: noop, removeEventListener: noop, location: { search: "", href: "http://x/", pathname: "/" },
    matchMedia: () => ({ matches: false, addEventListener: noop, removeEventListener: noop }),
    localStorage: { getItem: () => null, setItem: noop, removeItem: noop } });
  faces = await import("../board/src/ly1/faces");
  board = await import("../board/src/ly1/Board");
  silence = await import("../board/src/ly1/SilenceActions");
  model = await import("../board/src/model");
  Object.assign(globalThis, { document: { body: {}, documentElement: { classList: { contains: () => false } }, addEventListener: noop, removeEventListener: noop } });
});
afterAll(() => { for (const k of ["window", "addEventListener", "removeEventListener", "location", "matchMedia", "localStorage", "document"]) delete (globalThis as Record<string, unknown>)[k]; });

const box = (wait: Wait, silenced?: string) => renderToStaticMarkup(createElement(faces.WaitBox, { wait, state: { next: [], progress: progress as any }, silenced }));
const text = (html: string) => html.replace(/<[^>]+>/g, "").replace(/&#x27;/g, "'");
const label = (html: string) => /data-hold-label="">([^<]*)</.exec(html)?.[1];
const tone = (html: string) => /class="held-label flag (\w+)"/.exec(html)?.[1];

describe("the box, each kind", () => {
  it("a blocker: Blocked in red, no chip, its age and words", () => {
    const h = box({ kind: "blocked", text: "the push channel can't carry a key", at, key: "blocked:eng4:x" });
    expect([label(h), tone(h)]).toEqual(["Blocked", "blocked"]);
    expect(h).toContain('data-hold-box=""');
    expect(h).not.toContain('class="waits"');
    expect(text(h)).toMatch(/20m ago: the push channel can't carry a key/);
  });
  it("a question: Waiting for you in amber once it's the designer's, the PM in blue before; Asked … ago", () => {
    const you = box({ kind: "question", to: "you", text: "which port?", at });
    expect([label(you), tone(you)]).toEqual(["Waiting for", "you"]);
    expect(you).toMatch(/class="wait"[^>]*>you</);
    expect(text(you)).toContain("Asked 20m ago: which port?");
    const pm = box({ kind: "question", to: "the PM", text: "which port?", at });
    expect(tone(pm)).toBe("waiting");
    expect(pm).toMatch(/class="wait"[^>]*>the PM</);
  });
  it("you: a permission prompt, or the item it waits on by its code", () => {
    expect(box({ kind: "you", text: "A permission prompt in its window" })).toMatch(/class="wait"[^>]*>you</);
    const look = box({ kind: "you", id: "L-T187", text: "Look L-T187: The box" });
    expect(tone(look)).toBe("you");
    expect(look).toContain('<span class="code">L-T187</span> you');
  });
  it("another project: its name the chip, the park's why the reason", () => {
    const h = box({ kind: "project", project: "levain", text: "needs the Drawer (L-T80)", key: "project:eng3:levain" });
    expect([label(h), tone(h)]).toEqual(["Waiting for", "waiting"]);
    expect(h).toMatch(/class="wait"[^>]*>levain</);
    expect(text(h)).toContain("needs the Drawer (L-T80)");
  });
  it("another card: the hold's chip for it, with its state now", () => {
    const h = box({ kind: "card", card: "T184", branch: "feature/t184-usage", text: "Stacked on feature/t184-usage: merges after it" });
    expect(h).toContain('data-waits=""');
    expect(h).toContain('<span class="code">T184</span> in progress · eng2');
  });
  it("a job running on the PC (T329): Working on the PC, no chip, its line", () => {
    const h = box({ kind: "pc", working: true, text: "Tests: t327-ci · about 4 min left" });
    expect([label(h), tone(h)]).toEqual(["Working on the PC", "waiting"]);
    expect(h).not.toContain('class="wait"');
    expect(text(h)).toContain("Tests: t327-ci · about 4 min left");
    const w = box({ kind: "pc", to: "PC", text: "Tests: t327-ci · 2nd in line" });
    expect(label(w)).toBe("Waiting for");
    expect(w).toMatch(/class="wait"[^>]*>PC</);
    expect(text(w)).toContain("Tests: t327-ci · 2nd in line");
  });
  it("the PC, or the laptop: the job in the watchdog's words", () => {
    expect(box({ kind: "pc", to: "the PC", text: "Waiting for the PC" })).toMatch(/class="wait"[^>]*>the PC</);
    expect(box({ kind: "pc", to: "the laptop", text: "Bench running on the laptop" })).toMatch(/class="wait"[^>]*>the laptop</);
  });
  it("a plain park: Waiting, no chip, the reason", () => {
    const h = box({ kind: "parked", text: "held until T50 merges" });
    expect(label(h)).toBe("Waiting");
    expect(h).not.toContain('class="waits"');
    expect(text(h)).toContain("held until T50 merges");
  });
  it("silenced: says until when", () => {
    const until = new Date(Date.now() + 60 * 60_000);
    expect(text(box({ kind: "blocked", text: "x", at, key: "k" }, until.toISOString()))).toContain("Alerts silenced until " + silence.silencedWord(until.toISOString()));
    const tomorrow = new Date(); tomorrow.setDate(tomorrow.getDate() + 1); tomorrow.setHours(8, 0, 0, 0);
    expect(silence.silencedWord(tomorrow.toISOString())).toMatch(/^tomorrow /);
  });
  it("one time form, card and dialog alike: 24-hour", () => {
    const at = new Date(); at.setHours(16, 5, 0, 0);
    expect(silence.silencedWord(at.toISOString(), at.getTime() - 60_000)).toBe("16:05");
    const tomorrow = new Date(at); tomorrow.setDate(tomorrow.getDate() + 1); tomorrow.setHours(8, 0, 0, 0);
    expect(silence.silencedWord(tomorrow.toISOString(), at.getTime())).toBe("tomorrow 08:00");
  });
});

describe("the dialog's Silence", () => {
  const draw = (until?: string) => renderToStaticMarkup(createElement(silence.SilenceActions, { k: "blocked:eng4:x", until, silence: async () => "" }));
  it("not silenced: 1 hour, 4 hours, until tomorrow", () => {
    const h = draw();
    expect(h).toContain('data-silence="blocked:eng4:x"');
    for (const b of ["Silence 1 hour", "Silence 4 hours", "Silence until tomorrow"]) expect(h).toContain(b);
    expect(h).not.toContain("Unsilence");
  });
  it("ghost buttons: no outline variant's gradient border (it read as focus rings)", () => {
    expect(draw()).not.toContain("pill-gradient-border");
    expect(draw()).toContain("bg-transparent");
  });
  it("silenced: until when, and Unsilence", () => {
    const h = draw(new Date(Date.now() + 3_600_000).toISOString());
    expect(h).toContain("Alerts silenced until");
    expect(h).toContain("Unsilence");
    expect(h).not.toContain("Silence 1 hour");
  });
  it("the silenced line is small and muted", () => {
    expect(draw(new Date(Date.now() + 3_600_000).toISOString())).toMatch(/<span class="type-caption text-\[var\(--color-text-muted\)\]" data-silenced-until=/);
  });
});

describe("a Your work item's dialog: no Silence (T222: a decide, look, run or pair alerts once, never repeats)", () => {
  /** The model's dialog with `id` open (opened in the render, as a tap would). */
  const dialogOf = (s: any, id: string) => {
    let el: any;
    function Probe() {
      const m = model.useBoardModel(new Proxy({}, { get: () => async () => "" }) as any, s, null);
      if (m.open !== id) m.setOpen(id);
      el = m.dialog;
      return null;
    }
    renderToStaticMarkup(createElement(Probe));
    return el;
  };
  const pairState = { ...fixture, queue: { ...fixture.queue, look: [...fixture.queue.look, { id: "L9", what: "The colour", for: "D13" }] } };
  for (const [what, s, id] of [["a decide", fixture, "D12"], ["a look", fixture, "L7"], ["a run", fixture, "R4"]] as const) it(what, () => {
    const el = dialogOf(s, id);
    expect(el).toBeTruthy();
    expect(el.props.children.props.after).toBeFalsy();
    expect(renderToStaticMarkup(el.props.children)).not.toContain("data-silence=");
  });
  it("a look + decide pair", () => {
    const el = dialogOf(pairState, "L9");
    expect(el).toBeTruthy();
    expect(el.props.pair?.kind).toBe("pair");
    expect(el.props.after).toBeFalsy();
  });
});

describe("on the board", () => {
  const drawBoard = (s: unknown) => renderToStaticMarkup(createElement(board.Ly1Board, { board: new Proxy({}, { get: () => async () => "" }) as any, state: s as any, live: null, dark: true, onTheme: noop, updated: false }));
  const card = (html: string, id: string) => { const i = html.indexOf(`data-id="${id}"`); return i < 0 ? "" : html.slice(i, html.indexOf("</article>", i)); };
  it("a waiting member's card shows its box in place of the old line; one waiting on nothing shows none", () => {
    const blockedLine = { kind: "blocked", text: "/w/eng4: the billing API is down", at };
    const s = { ...fixture, inbox: { ...fixture.inbox, eng4: blockedLine }, waiting: { eng4: { kind: "blocked", text: "the billing API is down", at, key: `blocked:eng4:${at}` } } };
    const html = drawBoard(s);
    const eng4 = html.slice(html.indexOf("eng4"));
    expect(eng4).toContain('data-wait="blocked"');
    // the old red line is gone: the box carries it
    expect(eng4.slice(0, eng4.indexOf("</article>"))).not.toContain('class="flag blocked"');
    expect(card(html, "B3")).toContain("eng1");
    expect(card(html, "B3")).not.toContain("data-wait=");
  });
  it("a card waiting on an item never says silenced, even with a silence stored on that item (T222); a blocked member's does", () => {
    const until = new Date(Date.now() + 3_600_000).toISOString();
    const s = { ...fixture, waiting: { eng1: { kind: "you", id: "D12", item: "Decide:D12", text: "Decide D12: Primary button colour" } }, silences: { "Decide:D12": until } };
    expect(card(drawBoard(s), "B3")).toContain("data-wait=");
    expect(card(drawBoard(s), "B3")).not.toContain("data-silenced");
    const key = `blocked:eng1:${at}`;
    const b = { ...fixture, waiting: { eng1: { kind: "blocked", text: "the billing API is down", at, key } }, silences: { [key]: until } };
    expect(card(drawBoard(b), "B3")).toContain("data-silenced");
  });
  it("no waiting in the state (an older server): the old lines stay", () => {
    const s = { ...fixture, inbox: { ...fixture.inbox, eng4: { kind: "blocked", text: "/w/eng4: down", at } } };
    const html = drawBoard(s);
    expect(html).not.toContain("data-wait=");
    expect(html).toContain('class="flag blocked"');
  });
});
