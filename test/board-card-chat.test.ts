// @vitest-environment jsdom
// T453: the card chat on every card's sheet (board/src/ly1/CardChat.tsx): the thread as bubbles under "Host", the reply
// streamed in from card-chat-delta (connection.ts), the draft note's buttons by the member's state, a scope draft
// flagged, Wake asking first, Stop's empty box, each note marked held or sent, and the phone's tap to open. The look and
// the phone's pinned input run in a real browser: board/e2e/t453-capture.mjs, on the PC.
import { act, createElement } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { canStop, CardChat, chatMessages, draftButtons, eventWords, firstWords, isMessage, openDraft, pickCode, talkMessages, type CardAction, type ChatBrief, type ChatLine } from "../board/src/ly1/CardChat";
import type { CardHistoryEntry } from "../core/types";
import { CARD_DELTA, cardDeltaOf, lostLine, passDelta } from "../board/src/connection";
import fixture from "../board/e2e/fixture/card-chats.json";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const briefs = fixture.briefs as Record<string, ChatBrief>;
const lines = fixture.lines as unknown as Record<string, ChatLine[]>;
const history = fixture.history as unknown as Record<string, CardHistoryEntry[]>;
const brief = (over: Partial<ChatBrief> = {}): ChatBrief => ({ n: 1, lastAt: "", waiting: false, ...over });

describe("the thread (T453 step 1-2)", () => {
  it("the designer's messages and notes on the right, the host's on the left under Host, the PM's (T503) under PM", () => {
    const m = chatMessages(lines.B3!, briefs.B3).filter(isMessage);
    expect(m.map(x => x.from)).toEqual(["you", "pm", "you", "pm", "you", "pm"]);
    expect(m.filter(x => x.from === "pm").map(x => x.label)).toEqual(["Host", "Host", "PM"]);
  });
  it("a message waiting: the host's turn waits, with the words streamed so far once they come", () => {
    expect(chatMessages(lines.T6!, briefs.T6).at(-1)).toMatchObject({ from: "pm", label: "Host", waiting: true, text: "" });
    expect(chatMessages(lines.T6!, briefs.T6, "B5 is on its last").at(-1)).toMatchObject({ waiting: true, text: "B5 is on its last" });
    // answered: no waiting turn
    expect(chatMessages(lines.B3!, briefs.B3).some(x => x.waiting)).toBe(false);
  });
  // T444: the host waiting on the PM's reply to its ask
  it("the host asking the PM: its waiting turn says so, the words it streamed (its ask) not shown", () => {
    const l: ChatLine[] = [{ at: "1", from: "you", text: "a" }];
    expect(chatMessages(l, brief({ waiting: true, asking: true }), "Ask the PM: is it").at(-1)).toMatchObject({ waiting: true, asking: true, text: "" });
    expect(chatMessages(l, brief({ waiting: true })).at(-1)?.asking).toBeUndefined();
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

// T503: one thread that follows the card: its history as event lines through it, the PM's replies as bubbles
describe("the card's history on the thread (T503)", () => {
  it("events merged in by time, each list in its own order; the filed entry is the first message's, not an event", () => {
    const m = chatMessages(lines.B3!, briefs.B3, "", firstWords("B3", history.B3!), history.B3!);
    expect(m[0]).toMatchObject({ from: "you", key: "filed-B3", text: "The settings page, grouped and searchable" });
    expect(m.filter(x => x.from === "event").map(x => (x as { kind: string }).kind)).toEqual(["taken", "started", "question", "answer", "asked"]);
    // every event of the morning before the afternoon's chat
    const at = m.slice(1).map(x => x.at);
    expect(at).toEqual([...at].sort());
    expect(m.at(-1)).toMatchObject({ from: "pm", label: "PM" });
  });
  it("the history's filed words stand in for the sheet's own; another card's never", () => {
    expect(firstWords("T6", history.T6!, { id: "T6", text: "older words", at: "1" })?.text).toBe("Drag and drop between To do and Queued");
    expect(firstWords("T6", [], { id: "T6", text: "its own", at: "1" })?.text).toBe("its own");
    expect(firstWords("T6", [], { id: "T7", text: "another's", at: "1" })).toBeNull();
  });
  it("a PM reply after the host's draft leaves the draft open, and makes no host turn wait", () => {
    const l: ChatLine[] = [{ at: "1", from: "you", text: "a" }, { at: "2", from: "host", text: "b", draft: "do x" }, { at: "3", from: "pm", text: "seen" }];
    expect(openDraft(l)).toMatchObject({ text: "do x" });
    expect(chatMessages(l, null).some(x => isMessage(x) && x.waiting)).toBe(false);
  });
  it("an open item with no time (asked, waiting on the designer) stays after every dated message", () => {
    const l: ChatLine[] = [{ at: "2026-12-05T10:00:00.000Z", from: "you", text: "a" }, { at: "2026-12-05T10:01:00.000Z", from: "host", text: "b" }];
    const h: CardHistoryEntry[] = [{ at: "2026-12-05T09:00:00.000Z", kind: "taken", text: "" }, { at: "", kind: "asked", text: "Cream?" }];
    expect(chatMessages(l, null, "", null, h).map(x => x.from === "event" ? `event:${(x as { kind: string }).kind}` : x.from)).toEqual(["event:taken", "you", "pm", "event:asked"]);
  });
  it("lines from the card's old id (was, before a rename) are shown but never acted on: no draft from them, no wait", () => {
    const l: ChatLine[] = [{ at: "1", from: "you", text: "a", was: "T9" }, { at: "2", from: "host", text: "b", draft: "do x", was: "T9" }];
    expect(chatMessages(l, null).filter(isMessage).map(m => m.text)).toEqual(["a", "b"]);
    expect(openDraft(l)).toBeNull();
    expect(chatMessages([{ at: "1", from: "you", text: "a", was: "T9" }], null).some(x => isMessage(x) && x.waiting)).toBe(false);
    // the new id's own draft still opens
    expect(openDraft([...l, { at: "3", from: "host", text: "c", draft: "do y" }])).toMatchObject({ text: "do y" });
  });
  it("a PM reply landing while the host answers keeps the host's turn: Waiting for the Host, then the words streamed so far", () => {
    const l: ChatLine[] = [{ at: "1", from: "you", text: "where is it?" }, { at: "2", from: "pm", text: "I'll look too" }];
    expect(chatMessages(l, { n: 2, lastAt: "2", waiting: true }).at(-1)).toMatchObject({ key: "host-waiting", label: "Host", waiting: true, text: "" });
    expect(chatMessages(l, { n: 2, lastAt: "2", waiting: true }, "It is on step 2").at(-1)).toMatchObject({ key: "host-waiting", text: "It is on step 2" });
    // with no brief yet, the lines alone say it waits
    expect(chatMessages(l, null).at(-1)).toMatchObject({ key: "host-waiting" });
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
      return { json: async () => ({ ok: true, id, lines: lines[id] ?? [], history: history[id] ?? [] }) } as Response;
    }));
    vi.stubGlobal("requestAnimationFrame", (f: () => void) => setTimeout(f, 0));
    // jsdom has no matchMedia (the first bubble's image thumb asks where it opens)
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: false, media: q, addEventListener: () => {}, removeEventListener: () => {} }));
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
  // T482: a Task or Idea card's chat starts with the words (and images) it was filed with, the designer's
  const drawFiled = async (id: string, filed: { id: string; text: string; images?: string[]; at: string }) => {
    await act(async () => { root.render(createElement(CardChat, { ids: [id], chats: briefs, act: doAct, filed }, createElement("p", null, "details"))); });
    await act(async () => { await new Promise(r => setTimeout(r, 0)); });
  };
  it("T482: a card with no lines yet: the filed words and images are the first bubble, the designer's; no wait, no 'Nothing yet'", async () => {
    await drawFiled("T99", { id: "T99", text: "Split the settings page", images: ["attachments/a.png"], at: "2026-12-05T10:00:00Z" });
    const first = host.querySelector("[data-card-chat-list] [data-message]")!;
    expect(first.getAttribute("data-message")).toBe("you");
    expect(first.getAttribute("data-message-id")).toBe("filed-T99");
    expect(first.textContent).toContain("Split the settings page");
    expect(first.querySelector("img")?.getAttribute("src")).toContain("a.png");
    expect(host.querySelector("[data-thread-waiting]")).toBeNull();
    expect(host.textContent).not.toContain("Nothing yet");
  });
  it("T482: a card with lines: the filed words first, then the thread", async () => {
    await drawFiled("T41", { id: "T41", text: "the words it was filed with", at: "2026-12-01T10:00:00Z" });
    const ids = [...host.querySelectorAll("[data-card-chat-list] [data-message]")].map(m => m.getAttribute("data-message-id"));
    expect(ids[0]).toBe("filed-T41");
    expect(ids.length).toBe(1 + chatMessages(lines.T41!, briefs.T41).length);
  });
  it("T482: the filed words are another card's: not shown", async () => {
    await drawFiled("T41", { id: "T7", text: "elsewhere", at: "2026-12-01T10:00:00Z" });
    expect(host.textContent).not.toContain("elsewhere");
  });
  // T503: the same thread in every window
  const shown = () => [...host.querySelectorAll("[data-card-chat-list] [role='listitem']")].map(li => {
    const m = li.querySelector("[data-message]"), e = li.querySelector("[data-event]");
    if (li.querySelector("[data-talk-fold]")) return "fold";
    const mark = li.getAttribute("data-talk-mark") ?? li.querySelector("[data-talk-mark]")?.getAttribute("data-talk-mark");
    if (mark) return `mark:${mark}`;
    return m ? `${m.getAttribute("data-message")}:${m.getAttribute("data-message-id")}` : `event:${e?.getAttribute("data-event")}`;
  });
  it("T503: the member window (no filed words passed) shows the card's filed words, its history as event lines and the PM's reply", async () => {
    await draw(["B3", "B4"]);
    const list = host.querySelector("[data-card-chat-list]")!;
    expect(list.querySelector("[data-message]")?.getAttribute("data-message-id")).toBe("filed-B3");
    expect(list.querySelector("[data-message]")?.textContent).toContain("The settings page, grouped and searchable");
    expect([...list.querySelectorAll("[data-event]")].map(e => e.getAttribute("data-event"))).toEqual(["taken", "started", "question", "answer", "asked"]);
    // event lines aren't bubbles
    expect(list.querySelector("[data-event] [data-message]")).toBeNull();
    expect([...list.querySelectorAll("[data-message='pm'] .font-medium")].map(x => x.textContent)).toEqual(["Host", "Host", "PM"]);
    // a cut line opens to its whole text
    const asked = list.querySelector("[data-event='asked'] details")!;
    expect(asked.querySelector("[data-event-more]")).toBeTruthy();
    expect(asked.textContent).toContain("at the cost of a few more results");
  });
  it("T503: the queued window (filed words passed), the member window and the Completed window show the same thread", async () => {
    await drawFiled("T41", { id: "T41", text: "Settings sections collapse and remember their state", at: "2026-01-14T14:50:00.000Z" });
    const queued = shown();
    await draw(["T41"]);
    expect(shown()).toEqual(queued);
    await act(async () => { root.render(createElement(CardChat, { ids: ["T41"], chats: briefs, act: doAct }, createElement("p", null, "stats"))); });
    await act(async () => { await new Promise(r => setTimeout(r, 0)); });
    expect(shown()).toEqual(queued);
    expect(queued[0]).toBe("you:filed-T41");
    expect(queued.filter(x => x.startsWith("event:"))).toEqual(["event:taken", "event:started", "event:done", "event:back", "event:done", "event:look", "event:merged"]);
  });
  it("T503: an event line's words never repeat its label", async () => {
    for (const id of ["B3", "T41", "T6"]) {
      await draw([id]);
      for (const e of host.querySelectorAll("[data-event]")) {
        const [label, words] = [...e.querySelectorAll("span > span")].map(x => (x.textContent ?? "").trim());
        expect(label).toBeTruthy();
        expect(words.toLowerCase().startsWith(label!.toLowerCase())).toBe(false);
      }
    }
    await draw(["T6"]);
    expect(host.querySelector("[data-event='decide']")?.textContent).toContain("lands? Yes, hold it");
  });
  it("T503: the history is fetched again on a new board state while the chat stays open: a merge shows with no new chat line", async () => {
    await draw(["B3"]);
    expect(host.querySelector("[data-event='merged']")).toBeNull();
    const was = history.B3!;
    history.B3 = [...was, { at: "2026-01-15T15:00:00.000Z", kind: "merged", text: "" }];
    try {
      await draw(["B3"], { ...briefs });
      expect(host.querySelector("[data-event='merged']")?.textContent).toContain("Merged");
    } finally { history.B3 = was; }
  });
  // T506: the + conversation the card was made from, right after its filed words, folded after its first two lines
  it("T506: talk entries are bubbles after the filed words, the designer's on the right, folded after two; Show opens the rest", async () => {
    await draw(["T4"]);
    expect(shown().slice(0, 7)).toEqual(["you:filed-T4", "mark:head", "you:talk-0", "pm:talk-1", "fold", "mark:end", expect.stringMatching(/^you:you-0-/)]);
    // marked off: the label names the conversation, the divider where the card's own chat starts
    expect(host.querySelector("[data-talk-mark='head']")?.textContent).toBe("From the conversation Q12");
    expect(host.querySelector("[data-talk-mark='end']")?.textContent).toBe("This card");
    const fold = host.querySelector<HTMLButtonElement>("[data-talk-fold]")!;
    expect(fold.textContent).toBe("Show the whole conversation (2 more)");
    // the answer whole, under PM, never as an event line
    const answer = host.querySelector("[data-message-id='talk-1']")!;
    expect(answer.querySelector(".font-medium")?.textContent).toBe("PM");
    expect(answer.textContent).toContain("Nothing else moves");
    expect(host.querySelector("[data-event='talk']")).toBeNull();
    await press(fold);
    expect(host.querySelector("[data-talk-fold]")).toBeNull();
    expect(shown().slice(0, 7)).toEqual(["you:filed-T4", "mark:head", "you:talk-0", "pm:talk-1", "you:talk-2", "pm:talk-3", "mark:end"]);
    // the card's own chat follows the conversation
    expect(shown()[7]).toMatch(/^you:you-0-/);
  });
  it("T506: a card with no conversation: no talk, no fold", async () => {
    await draw(["B3"]);
    expect(shown().some(x => x.includes("talk") || x.startsWith("mark:"))).toBe(false);
    expect(host.querySelector("[data-talk-fold]")).toBeNull();
  });
  it("T506: talkMessages labels the conclusion; a short conversation isn't folded; eventWords has Talk", () => {
    const h: CardHistoryEntry[] = [
      { at: "1", kind: "talk", who: "you", text: "q" }, { at: "2", kind: "talk", who: "pm", text: "a…", full: "a whole" },
      { at: "3", kind: "talk", who: "conclusion", text: "c" },
    ];
    expect(talkMessages(h).map(m => [m.from, m.label, m.text])).toEqual([["you", undefined, "q"], ["pm", "PM", "a whole"], ["pm", "Conclusion", "c"]]);
    // nothing after the talk: the label, no divider
    expect(chatMessages([], null, "", null, h).map(m => m.key)).toEqual(["talk-head", "talk-0", "talk-1", "talk-2"]);
    const four = [...h, { at: "4", kind: "talk" as const, who: "you", text: "r" }];
    expect(chatMessages([], null, "", null, four).map(m => m.key)).toEqual(["talk-head", "talk-0", "talk-1", "talk-fold"]);
    expect(chatMessages([], null, "", null, four, true).map(m => m.key)).toEqual(["talk-head", "talk-0", "talk-1", "talk-2", "talk-3"]);
    // the card's own chat after it: the divider between; the label names the conversation by its entries' id
    const after = chatMessages([{ at: "9", from: "you", text: "own" }], null, "", null, four.map(e => ({ ...e, id: "Q7" })));
    const keys = after.map(m => m.key), end = keys.indexOf("talk-end");
    expect(keys.slice(end - 1, end + 2)).toEqual(["talk-fold", "talk-end", expect.stringMatching(/^you-0-/)]);
    expect(after[0]).toMatchObject({ from: "mark", text: "From the conversation Q7" });
    expect(eventWords.talk).toBe("Talk");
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
  it("T444: while the host asks the PM, its turn and the input say Asking the PM", async () => {
    await draw(["T6"], { ...briefs, T6: { ...briefs.T6!, asking: true } });
    expect(host.querySelector("[data-thread-waiting]")?.textContent).toContain("Asking the PM");
    expect(host.querySelector("[data-card-chat-foot] textarea")?.getAttribute("placeholder")).toBe("The host is asking the PM…");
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
    // the end: as far as the box scrolls, its height less the view (T619's useFollow; a browser clamps 1000 to it)
    expect(top).toBe(800);
  });
  it("labels a note cancelled by a stop", async () => {
    const note: ChatLine = { at: "2026-01-15T14:45:00.000Z", from: "note", text: "Match section names", status: "cancelled" };
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ ok: true, id: "B3", lines: [note], history: [] }));
    await draw(["B3"]);
    expect(host.querySelector("[data-note-mark='cancelled'] .flag")?.textContent).toBe("Cancelled by a stop");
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
