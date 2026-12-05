// @vitest-environment jsdom
// T453: the card chat on every card's sheet (board/src/ly1/CardChat.tsx): the thread as bubbles under "Host", the reply
// streamed in from card-chat-delta (connection.ts), the draft note's buttons by the member's state, a scope draft
// flagged, Wake asking first, Stop's empty box, each note marked held or sent, and the phone's tap to open. The look and
// the phone's pinned input run in a real browser: board/e2e/t453-capture.mjs, on the PC.
import { act, createElement } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { canStop, CardChat, chatMessages, draftButtons, openDraft, pickCode, type CardAction, type ChatBrief, type ChatLine } from "../board/src/ly1/CardChat";
import { CARD_DELTA, cardDeltaOf, lostLine, passDelta } from "../board/src/connection";
import fixture from "../board/e2e/fixture/card-chats.json";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const briefs = fixture.briefs as Record<string, ChatBrief>;
const lines = fixture.lines as unknown as Record<string, ChatLine[]>;
const brief = (over: Partial<ChatBrief> = {}): ChatBrief => ({ n: 1, lastAt: "", waiting: false, ...over });

describe("the thread (T453 step 1-2)", () => {
  it("the designer's messages and notes on the right, the host's on the left under Host", () => {
    const m = chatMessages(lines.B3!, briefs.B3);
    expect(m.map(x => x.from)).toEqual(["you", "pm", "you", "pm", "you"]);
    expect(m.filter(x => x.from === "pm").every(x => x.label === "Host")).toBe(true);
  });
  it("a message waiting: the host's turn waits, with the words streamed so far once they come", () => {
    expect(chatMessages(lines.T6!, briefs.T6).at(-1)).toMatchObject({ from: "pm", label: "Host", waiting: true, text: "" });
    expect(chatMessages(lines.T6!, briefs.T6, "B5 is on its last").at(-1)).toMatchObject({ waiting: true, text: "B5 is on its last" });
    // answered: no waiting turn
    expect(chatMessages(lines.B3!, briefs.B3).some(x => x.waiting)).toBe(false);
  });
  it("a note after the designer's message doesn't hide the host's turn", () => {
    const l: ChatLine[] = [{ at: "1", from: "you", text: "a" }, { at: "2", from: "note", text: "n", status: "held" }];
    expect(chatMessages(l, brief({ waiting: true })).at(-1)).toMatchObject({ waiting: true, label: "Host" });
    expect(chatMessages(l, brief({ waiting: false })).at(-1)?.waiting).toBeUndefined();
  });
  it("a failed host turn says so", () => {
    expect(chatMessages([{ at: "1", from: "you", text: "a" }, { at: "2", from: "host", text: "", failed: true }], brief()).at(-1)?.text).toMatch(/couldn't answer/);
  });
});

describe("the draft note (T453 step 4)", () => {
  it("open only while it's the newest line", () => {
    expect(openDraft(lines.T4!)).toMatchObject({ scope: true, text: expect.stringContaining("filter by release") });
    expect(openDraft(lines.B6!)).toMatchObject({ scope: false });
    // a note sent after it closes it
    expect(openDraft(lines.B3!)).toBeNull();
  });
  it("buttons by state: working Send note; stopped Send note (it waits) and Wake at its price; none Add to card", () => {
    expect(draftButtons(brief({ state: "working" }))).toEqual({ send: "Send note", waits: false, wake: null });
    expect(draftButtons(brief({ state: "idle", price: 0.38 }))).toEqual({ send: "Send note", waits: true, wake: "Wake · $0.38" });
    expect(draftButtons(brief({ state: "exited", price: null }))).toEqual({ send: "Send note", waits: true, wake: "Wake" });
    expect(draftButtons(brief({ state: "none" }))).toEqual({ send: "Add to card", waits: false, wake: null });
    expect(draftButtons(undefined).send).toBe("Add to card");
    // the PM reviews its done: the note goes to the PM, nothing wakes (T452 refuses Wake then)
    expect(draftButtons(brief({ state: "idle", price: 0.38, reviewing: true }))).toEqual({ send: "Send note", waits: false, wake: null, toPm: true });
  });
  it("Stop shows only while the member is working or idle on this card", () => {
    expect(canStop(brief({ member: "eng1", state: "working", onCard: true }))).toBe(true);
    expect(canStop(brief({ member: "eng1", state: "idle", onCard: true }))).toBe(true);
    expect(canStop(brief({ member: "eng1", state: "working", onCard: false }))).toBe(false);
    expect(canStop(brief({ member: "eng1", state: "exited", onCard: true }))).toBe(false);
    expect(canStop(brief({ state: "none" }))).toBe(false);
  });
  it("a member on two cards opens on the one it's on", () => {
    expect(pickCode(["B3", "B4"], { B4: brief({ onCard: true }) })).toBe("B4");
    expect(pickCode(["B3", "B4"], {})).toBe("B3");
  });
});

describe("the delta passed on (connection.ts)", () => {
  it("only card-chat-delta, as { id, text }", () => {
    expect(cardDeltaOf({ type: "card-chat-delta", id: "T6", text: "so far" })).toEqual({ id: "T6", text: "so far" });
    expect(cardDeltaOf({ type: "pulse" })).toBeNull();
    const seen: unknown[] = [];
    const t = new EventTarget();
    t.addEventListener(CARD_DELTA, e => seen.push((e as CustomEvent).detail));
    expect(passDelta({ type: "state" }, t)).toBe(false);
    expect(passDelta({ type: "card-chat-delta", id: "T6", text: "x" }, t)).toBe(true);
    expect(seen).toEqual([{ id: "T6", text: "x" }]);
  });
  it("a lost message keeps what was typed", () => {
    expect(lostLine({ kind: "card-chat", id: "T6", text: "a" } as never, "offline")).toMatch(/^Your message on T6 didn't go through.*What you typed is kept/);
    expect(lostLine({ kind: "card-wake", id: "B8" } as never, "timeout")).toMatch(/^Wake on B8 may not have gone through/);
  });
});

describe("the chat in a sheet (DOM)", () => {
  let host: HTMLDivElement, root: Root;
  let sent: CardAction[];
  beforeEach(() => {
    host = document.createElement("div"); document.body.append(host); root = createRoot(host); sent = [];
    vi.stubGlobal("fetch", vi.fn(async (u: string) => {
      const id = new URL(u, "http://x").searchParams.get("id")!;
      return { json: async () => ({ ok: true, id, lines: lines[id] ?? [] }) } as Response;
    }));
    vi.stubGlobal("requestAnimationFrame", (f: () => void) => setTimeout(f, 0));
  });
  afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
  const doAct = async (a: CardAction) => { sent.push(a); return true; };
  const draw = async (ids: string[], over: Record<string, ChatBrief> = briefs, narrow = false) => {
    await act(async () => { root.render(createElement(CardChat, { ids, chats: over, act: doAct, narrow }, createElement("p", { "data-details": true }, "the card's details"))); });
    await act(async () => { await new Promise(r => setTimeout(r, 0)); });
  };
  const button = (words: string | RegExp) => [...host.querySelectorAll("button")].find(b => (typeof words === "string" ? b.textContent === words : words.test(b.textContent ?? "")));
  const press = async (b?: Element) => { expect(b).toBeTruthy(); await act(async () => { (b as HTMLElement).click(); }); await act(async () => { await new Promise(r => setTimeout(r, 0)); }); };

  it("under the details: the thread, Host's answers, and the input at the foot", async () => {
    await draw(["T41"]);
    expect(host.querySelector("[data-dialog-scroll] [data-details]")).toBeTruthy();
    expect(host.querySelector("[data-dialog-scroll] [data-card-chat='T41']")).toBeTruthy();
    expect(host.querySelectorAll("[data-message='pm']")).toHaveLength(2);
    expect([...host.querySelectorAll("[data-message='pm'] .font-medium")].map(x => x.textContent)).toEqual(["Host", "Host"]);
    // the input pinned outside the scrolling body
    expect(host.querySelector("[data-dialog-scroll] [data-card-chat-input]")).toBeNull();
    expect(host.querySelector("[data-card-chat-foot] textarea")).toBeTruthy();
    expect(host.querySelector("[data-note-mark='sent']")?.textContent).toContain("Sent");
  });
  it("the reply streams in: the thinking mark, then the words as they grow", async () => {
    await draw(["T6"]);
    expect(host.querySelector("[data-thread-waiting]")?.textContent).toContain("Waiting for the Host");
    expect(host.querySelector("[data-card-chat-foot] textarea")?.hasAttribute("disabled")).toBe(true);
    await act(async () => { passDelta({ type: "card-chat-delta", id: "T6", text: "B5 is on its **last step**" }, window); });
    expect(host.querySelector("[data-thread-waiting] [data-streaming]")?.innerHTML).toContain("<strong>last step</strong>");
    // another card's words don't land here
    await act(async () => { passDelta({ type: "card-chat-delta", id: "T4", text: "elsewhere" }, window); });
    expect(host.textContent).not.toContain("elsewhere");
  });
  it("a scope draft with no member: flagged, Add to card sends it as a scope note", async () => {
    await draw(["T4"]);
    expect(host.querySelector("[data-draft-note='scope'] [data-scope-flag]")?.textContent).toBe("Changes the brief: check the wording");
    expect(button("Wake")).toBeUndefined();
    await press(button("Add to card"));
    expect(sent).toEqual([{ kind: "card-note", id: "T4", text: "The completed tab also gets a filter by release, beside the search.", scope: true }]);
    expect(host.querySelector("[data-draft-note]")).toBeNull();
  });
  it("a stopped member: Send note waits; Wake asks first, then holds the note and wakes", async () => {
    await draw(["B6"]);
    expect(host.textContent).toContain("Send note waits for its next round");
    expect(host.querySelector("[data-note-mark='held']")?.textContent).toContain("Held for its next round");
    expect(host.querySelector("[data-held-count]")?.textContent).toBe("1 note held for eng3's next round");
    await press(button("Wake · $0.38"));
    expect(sent).toEqual([]);
    expect(host.querySelector("[data-wake-confirm]")?.textContent).toContain("It costs about $0.38");
    await press(button("Wake eng3"));
    expect(sent).toEqual([{ kind: "card-note", id: "B6", text: "Drop the illustration below 400 px; keep it on wider screens.", scope: false }, { kind: "card-wake", id: "B6" }]);
  });
  it("Stop opens an empty box, never the draft, and sends the words as typed", async () => {
    await draw(["B6"]);
    await press(button("Stop eng3"));
    const box = host.querySelector<HTMLTextAreaElement>("[data-stop-step] textarea")!;
    expect(box.value).toBe("");
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, "  stop after the commit ");
      box.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await press(host.querySelector("[data-stop-confirm]")!);
    expect(sent).toEqual([{ kind: "card-stop", id: "B6", words: "  stop after the commit " }]);
  });
  it("a card in the PM's review: its draft goes to the PM, nothing wakes, its note marked to the PM", async () => {
    await draw(["B8"]);
    expect(host.textContent).toContain("Goes to the PM: its review is running");
    expect(button(/^Wake/)).toBeUndefined();
    expect(host.querySelector("[data-note-mark='pm']")).toBeTruthy();
    await press(button("Send note"));
    expect(sent).toEqual([{ kind: "card-note", id: "B8", text: "The sheet opens with ? as well as from the menu.", scope: false }]);
  });
  it("the PM's sheet (no card): no chat, no endless Loading, no foot", async () => {
    await draw([]);
    expect(host.querySelector("[data-details]")).toBeTruthy();
    expect(host.querySelector("[data-card-chat]")).toBeNull();
    expect(host.textContent).not.toContain("Chat about");
    expect(host.textContent).not.toContain("Loading the chat");
    expect(host.querySelector("[data-card-chat-foot]")).toBeNull();
  });
  it("one Wake at a time: the foot's hides while the draft with its own Wake is open", async () => {
    await draw(["B6"]);
    expect(host.querySelector("[data-draft-wake]")).toBeTruthy();
    expect(host.querySelector("[data-held-wake]")).toBeNull();
    expect(host.querySelector("[data-held-count]")).toBeTruthy();
    await press(button("Send note"));
    expect(host.querySelector("[data-draft-note]")).toBeNull();
    expect(host.querySelector("[data-held-wake]")?.textContent).toBe("Wake · $0.38");
  });
  it("the foot's Wake ask closes while a draft opens, and doesn't come back unasked once the draft is sent", async () => {
    const full = lines.B6!;
    const { draft: _d, ...plain } = full.at(-1)!;
    lines.B6 = [...full.slice(0, -1), plain as ChatLine];
    try {
      await draw(["B6"]);
      await press(host.querySelector("[data-held-wake]")!);
      expect(host.querySelector("[data-held-wake-confirm]")).toBeTruthy();
      // the host's next answer carries a draft: its own Wake, and the foot's ask closes
      lines.B6 = full;
      await draw(["B6"], { ...briefs, B6: { ...briefs.B6!, n: briefs.B6!.n + 1 } });
      expect(host.querySelector("[data-draft-wake]")).toBeTruthy();
      expect(host.querySelector("[data-held-wake-confirm]")).toBeNull();
      await press(button("Send note"));
      expect(host.querySelector("[data-held-wake-confirm]")).toBeNull();
      expect(host.querySelector("[data-held-wake]")).toBeTruthy();
    } finally { lines.B6 = full; }
  });
  it("switching a member's card opens the other on its newest message, though the reader had scrolled up", async () => {
    await draw(["B3", "B4"]);
    const box = host.querySelector<HTMLElement>("[data-dialog-scroll]")!;
    let top = 0;
    Object.defineProperty(box, "scrollHeight", { configurable: true, get: () => 1000 });
    Object.defineProperty(box, "clientHeight", { configurable: true, get: () => 200 });
    Object.defineProperty(box, "scrollTop", { configurable: true, get: () => top, set: v => { top = v; } });
    // past the sheet's opening moments, the reader scrolls up: unstuck
    const now = performance.now();
    vi.spyOn(performance, "now").mockReturnValue(now + 10_000);
    top = 0;
    await act(async () => { box.dispatchEvent(new Event("scroll")); });
    await press(button(/^B4/));
    expect(host.querySelector("[data-card-chat]")?.getAttribute("data-card-chat")).toBe("B4");
    expect(top).toBe(1000);
  });
  it("a note's mark on its own row under its bubble, not beside the time", async () => {
    await draw(["B6"]);
    const mark = host.querySelector("[data-note-mark='held']")!;
    expect(mark.closest("[data-message]")).toBeNull();
    expect(mark.previousElementSibling?.getAttribute("data-message")).toBe("you");
  });
  it("with no member the draft's box is the card's", async () => {
    await draw(["T4"]);
    expect(host.querySelector("[data-draft-note] label")?.textContent?.trim()).toBe("Note for the card");
  });
  it("no Stop for a card nobody is on", async () => {
    await draw(["T41"]);
    expect(button(/^Stop/)).toBeUndefined();
  });
  it("a member with two cards: the switch, opening on the card it's on", async () => {
    await draw(["B3", "B4"], { ...briefs, B3: { ...briefs.B3!, onCard: false }, B4: { ...briefs.B4!, onCard: true } });
    expect(host.querySelector("[data-card-chat]")?.getAttribute("data-card-chat")).toBe("B4");
    expect(host.textContent).toContain("B4 · on it");
  });
  it("the phone: the chat opens on a tap under the details", async () => {
    await draw(["T41"], briefs, true);
    expect(host.querySelector("[data-card-chat]")).toBeNull();
    expect(host.querySelector("[data-card-chat-foot]")).toBeNull();
    await press(host.querySelector("[data-card-chat-open]")!);
    expect(host.querySelector("[data-card-chat='T41']")).toBeTruthy();
    expect(host.querySelector("[data-card-chat-foot] textarea")).toBeTruthy();
  });
  it("a message sent: the board's card-chat action, the box emptied", async () => {
    await draw(["B3"]);
    const box = host.querySelector<HTMLTextAreaElement>("[data-card-chat-foot] textarea")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, "Is the search done?");
      box.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => { box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    expect(sent).toEqual([{ kind: "card-chat", id: "B3", text: "Is the search done?" }]);
    expect(box.value).toBe("");
  });
});
