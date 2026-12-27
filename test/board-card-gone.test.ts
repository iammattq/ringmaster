// T292: "sometimes when I read a card it just disappears… I didn't click anything." Every dialog followed its item:
// when the item left its list (a withdraw, a re-post under a new id, a look gone stale, a look pairing with the open
// decide, a Queued card taken) the dialog closed as the designer read it. And a new harness version reloaded the page
// at any 2 s without a touch, which is what reading is. These tests reproduce each and show it no longer happens.
import { createElement as h, act } from "../board/node_modules/react";
import { createRoot } from "../board/node_modules/react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { followSlot, held, ideaGone, reposted, slotGone, ticketGone } from "../board/src/gone";
import { reloadAction, QUIET_MS, READ_MS } from "../core/board/reload.mjs";

/* ---- a tiny stand-in DOM, as test/board-pile-empty-hooks.test.ts: the hook renders nothing ---- */
class N {
  kids: N[] = []; parent: N | null = null; attrs: Record<string, string> = {}; data = ""; namespaceURI = "http://www.w3.org/1999/xhtml";
  style = { setProperty() {}, removeProperty() {} }; get ownerDocument() { return doc; }
  constructor(public nodeType: number, public tagName = "") {}
  get firstChild() { return this.kids[0] ?? null; } get nextSibling() { return this.parent?.kids[this.parent.kids.indexOf(this) + 1] ?? null; }
  appendChild(c: N) { this.kids.push(c); c.parent = this; return c; } insertBefore(c: N) { return this.appendChild(c); } removeChild(c: N) { this.kids.splice(this.kids.indexOf(c), 1); return c; }
  setAttribute(k: string, v: string) { this.attrs[k] = v; } removeAttribute(k: string) { delete this.attrs[k]; } addEventListener() {} removeEventListener() {}
}
const win: Record<string, unknown> = { HTMLIFrameElement: class {}, addEventListener() {}, removeEventListener() {} };
const head = new N(1, "HEAD");
const doc = Object.assign(new N(9), { defaultView: win, head, body: { style: { userSelect: "" } }, visibilityState: "visible", getElementsByTagName: () => [head], querySelector: () => null, querySelectorAll: () => [], createElement: (t: string) => new N(1, t.toUpperCase()), createTextNode: (s: string) => Object.assign(new N(3), { data: s }) });
for (const [k, v] of Object.entries({ window: win, document: doc, HTMLElement: N, IS_REACT_ACT_ENVIRONMENT: true })) Object.defineProperty(globalThis, k, { value: v, configurable: true });
vi.spyOn(console, "error").mockImplementation(() => {});

const decide = (id: string, title = "Merge it?") => ({ id, title, q: title, options: ["Merge", "Not now"] });
const look = (id: string, f?: string) => ({ id, title: "The new card", what: "the card", branch: "b", verifiedAt: "abcdef0", screenshot: "a.png", target: "b.png", ...(f ? { for: f } : {}) });
const board = (q: { decide?: object[]; look?: object[]; run?: object[]; hidden?: Record<string, string> }, more: object = {}) => ({
  project: { name: "p" }, queue: { decide: [], look: [], run: [], ...q }, answers: {}, todo: [], next: [], ids: { queued: {} }, work: { people: [] }, questions: [], ...more,
}) as never;

type Model = { open: string | null; setOpen: (id: string | null) => void; dialog: { props: { open: boolean; gone?: { props: { why: string; next?: { id: string } } }; children?: unknown } } | null };
async function model() {
  const { useBoardModel } = await import("../board/src/model");
  let m: Model | null = null;
  const Probe = ({ s }: { s: never }) => { m = useBoardModel({ act: async () => true } as never, s, null) as never; return null; };
  const root = createRoot(doc.createElement("div") as never);
  const show = async (s: never) => { await act(async () => root.render(h(Probe, { s }))); return m!; };
  return { show };
}
/** The open dialog's gone note, for a lone item (in its ItemBody) or a pair (on the PairDialog). */
const goneOf = (m: Model) => {
  const d = m.dialog!.props as { gone?: { props: { why: string } }; children?: unknown };
  if (d.gone) return d.gone.props;
  const kids = (Array.isArray(d.children) ? d.children : [d.children]) as { props?: { gone?: { props: { why: string; next?: { id: string } } } } }[];
  return kids.find(k => k?.props?.gone)?.props?.gone?.props;
};

describe("an open Your work card whose item goes (T292)", () => {
  it("withdrawn: the dialog stays open and says the PM took it off, with the PM's why", async () => {
    const { show } = await model();
    let m = await show(board({ decide: [decide("D-1")] }));
    await act(async () => m.setOpen("D-1"));
    m = await show(board({ decide: [] }, { pmLog: [{ at: "", text: "Withdrew D-1 (Merge it?): superseded by D-2", kind: "other" }] }));
    expect(m.dialog?.props.open).toBe(true);
    expect(goneOf(m)?.why).toBe("The PM took this off: superseded by D-2");
  });
  it("withdrawn and re-posted under a new id (D-T289m → D-T289m2): it says so and offers the new one", async () => {
    const { show } = await model();
    let m = await show(board({ decide: [decide("D-T289m")] }));
    await act(async () => m.setOpen("D-T289m"));
    m = await show(board({ decide: [decide("D-T289m2", "Merge it, with captures?")] }));
    expect(m.dialog?.props.open).toBe(true);
    expect(goneOf(m)?.next?.id).toBe("D-T289m2");
  });
  it("a look gone stale (hidden by the gate): it says why", async () => {
    const { show } = await model();
    let m = await show(board({ look: [look("L-1")] }));
    await act(async () => m.setOpen("L-1"));
    m = await show(board({ look: [], hidden: { "L-1": "stale: b is at 1234567, the look was checked at abcdef0" } }));
    expect(m.dialog?.props.open).toBe(true);
    expect(goneOf(m)?.why).toMatch(/^Hidden until the PM checks it again: stale/);
  });
  it("a look arriving for the open decide: the dialog follows the pair, never closes", async () => {
    const { show } = await model();
    let m = await show(board({ decide: [decide("D-1")] }));
    await act(async () => m.setOpen("D-1"));
    m = await show(board({ decide: [decide("D-1")], look: [look("L-1", "D-1")] }));
    expect(m.open).toBe("L-1");
    expect(m.dialog?.props.open).toBe(true);
    expect(goneOf(m)).toBeUndefined();
  });
  it("a pair's decide withdrawn: the dialog says so, never quietly becomes the look (review 1)", async () => {
    const { show } = await model();
    let m = await show(board({ decide: [decide("D-1")], look: [look("L-1", "D-1")] }));
    await act(async () => m.setOpen("L-1"));
    m = await show(board({ decide: [], look: [look("L-1", "D-1")] }, { pmLog: [{ at: "", text: "Withdrew D-1 (Merge it?): not needed", kind: "other" }] }));
    expect(m.dialog?.props.open).toBe(true);
    expect(goneOf(m)?.why).toBe("The PM took this off: not needed");
  });
  it("a pair's decide answered elsewhere: the dialog says the answer, never becomes the look", async () => {
    const { show } = await model();
    let m = await show(board({ decide: [decide("D-1")], look: [look("L-1", "D-1")] }));
    await act(async () => m.setOpen("L-1"));
    m = await show(board({ decide: [decide("D-1")], look: [look("L-1", "D-1")] }, { answers: { "D-1": "Merge" } }));
    expect(m.open).toBe("L-1");
    expect(goneOf(m)?.why).toBe("Answered: Merge");
  });
  it("the pair's look going: the dialog says why, never quietly becomes the decide", async () => {
    const { show } = await model();
    let m = await show(board({ decide: [decide("D-1")], look: [look("L-1", "D-1")] }));
    await act(async () => m.setOpen("L-1"));
    m = await show(board({ decide: [decide("D-1")], hidden: { "L-1": "stale" } }));
    expect(m.open).toBe("L-1");
    expect(m.dialog?.props.open).toBe(true);
    expect(goneOf(m)?.why).toBe("Hidden until the PM checks it again: stale");
  });
  it("a pair opened and closed, its decide goes, then its look opened: the look shows, no gone note (review 2)", async () => {
    const { show } = await model();
    let m = await show(board({ decide: [decide("D-1")], look: [look("L-1", "D-1")] }));
    await act(async () => m.setOpen("L-1"));
    await act(async () => m.setOpen(null));
    m = await show(board({ decide: [decide("D-1")], look: [look("L-1", "D-1")] }, { answers: { "D-1": "Merge" } }));
    await act(async () => m.setOpen("L-1"));
    m = await show(board({ decide: [decide("D-1")], look: [look("L-1", "D-1")] }, { answers: { "D-1": "Merge" } }));
    expect(m.open).toBe("L-1");
    expect(m.dialog?.props.open).toBe(true);
    expect(goneOf(m)).toBeUndefined();
  });
  it("withdrawing D-T246 never offers D-T246m, on the list all along; a new D-T246b is offered (review 1)", async () => {
    const { show } = await model();
    let m = await show(board({ decide: [decide("D-T246"), decide("D-T246m", "Merge it?")] }));
    await act(async () => m.setOpen("D-T246"));
    m = await show(board({ decide: [decide("D-T246m", "Merge it?")] }));
    expect(goneOf(m)?.next).toBeUndefined();
    m = await show(board({ decide: [decide("D-T246m", "Merge it?"), decide("D-T246b")] }));
    expect(goneOf(m)?.next?.id).toBe("D-T246b");
  });
  it("the list refreshed with the item still there (a new state object): stays open, nothing said", async () => {
    const { show } = await model();
    let m = await show(board({ decide: [decide("D-1"), decide("D-2")] }));
    await act(async () => m.setOpen("D-2"));
    m = await show(board({ decide: [decide("D-2"), decide("D-3")] }));
    expect(m.dialog?.props.open).toBe(true);
    expect(goneOf(m)).toBeUndefined();
  });
  it("closed by the designer, it closes; an id never on the board opens nothing", async () => {
    const { show } = await model();
    let m = await show(board({ decide: [decide("D-1")] }));
    await act(async () => m.setOpen("D-1"));
    await act(async () => m.setOpen(null));
    m = await show(board({ decide: [] }));
    expect(m.dialog?.props.open).toBe(false);
    await act(async () => m.setOpen("D-9"));
    m = await show(board({ decide: [] }));
    expect(m.dialog?.props.open ?? false).toBe(false);
  });
});

describe("the pieces", () => {
  it("held: open while found; gone only for the item it showed", () => {
    const id = (x: { id: string }) => x.id;
    expect(held("a", { id: "a" }, { id: "a" }, id)).toEqual({ open: true, gone: false });
    expect(held("a", null, { id: "a" }, id)).toEqual({ open: true, gone: true });
    expect(held("b", null, { id: "a" }, id)).toEqual({ open: false, gone: false });
    expect(held(null, null, { id: "a" }, id)).toEqual({ open: false, gone: false });
  });
  it("a re-post's id, not another item's", () => {
    expect(reposted("D-T289m", "D-T289m2")).toBe(true);
    expect(reposted("D-T2", "D-T2b")).toBe(true);
    expect(reposted("D-T2", "D-T29")).toBe(false);
    expect(reposted("D-T2", "D-T2")).toBe(false);
  });
  it("followSlot finds the slot that holds the same item, only when none of it left", () => {
    const pair = { kind: "pair", id: "L-1", title: "x", decide: { id: "D-1" } };
    expect(followSlot({ kind: "decide", id: "D-1", title: "x" }, [pair])).toBe(pair);
    expect(followSlot({ kind: "decide", id: "D-2", title: "x" }, [pair])).toBeNull();
    expect(followSlot(pair, [{ kind: "look", id: "L-1", title: "x" }])).toBeNull();
    expect(followSlot(pair, [{ kind: "decide", id: "D-1", title: "x" }])).toBeNull();
  });
  it("answered elsewhere says the answer", () => {
    expect(slotGone({ kind: "decide", id: "D-1", title: "x" }, { answers: { "D-1": "Merge" }, queue: { decide: [], look: [] } } as never, []).why).toBe("Answered: Merge");
  });
  it("a Queued card taken, sent back, or off; an idea queued", () => {
    const t = { id: "T5", text: "x", at: "" };
    expect(ticketGone(t, { todo: [], progress: { stages: { T5: { stage: "building", who: "eng2" } } } } as never)).toBe("Started by eng2: it's in Build and Deploy now.");
    expect(ticketGone(t, { todo: [t] } as never)).toBe("Parked: it's a Parked feature now.");
    expect(ticketGone(t, { todo: [] } as never)).toBe("The PM took this off Queued.");
    expect(ideaGone(t, { next: [t] } as never)).toBe("Queued: it's in Queued now.");
  });
});

describe("a new harness version while the page is read (T292)", () => {
  const t0 = 1_000_000;
  const at = (o: object) => reloadAction({ loaded: "a", current: "b", lastInputAt: t0, visibleSince: t0 - 60_000, ...o });
  it("in view and untouched (being read): waits, where it used to reload after QUIET_MS", () => {
    expect(at({ visible: true, now: t0 + QUIET_MS })).toBe("wait");
    expect(at({ visible: true, now: t0 + READ_MS - 1 })).toBe("wait");
  });
  it("left alone READ_MS, or out of view: reloads", () => {
    expect(at({ visible: true, now: t0 + READ_MS })).toBe("reload");
    expect(at({ visible: false, now: t0 + QUIET_MS })).toBe("reload");
  });
  it("just come back into view, nothing touched since: reloads before anything is read", () => {
    expect(reloadAction({ loaded: "a", current: "b", lastInputAt: t0, visible: true, visibleSince: t0 + 5_000, now: t0 + 5_500 })).toBe("reload");
    expect(reloadAction({ loaded: "a", current: "b", lastInputAt: t0, visible: true, visibleSince: t0 + 5_000, now: t0 + 5_000 + QUIET_MS })).toBe("wait");
  });
  it("a dialog open still only notes", () => {
    expect(at({ visible: false, dialog: true, now: t0 + READ_MS })).toBe("note");
  });
});

describe("useReloadOnUpdate: a new version arriving on a page in view and being read (review 1)", () => {
  it("in view, untouched for minutes, the version changes: it waits, never reloads", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval", "setTimeout", "clearTimeout"] });
    const reload = vi.fn();
    const fetch = vi.fn(async () => ({ ok: true, status: 200, text: async () => '<script src="/assets/a.js"></script>', headers: { get: () => "text/javascript" } }));
    for (const [k, v] of Object.entries({ location: { reload }, fetch, navigator: { onLine: true } })) Object.defineProperty(globalThis, k, { value: v, configurable: true });
    try {
      const { useReloadOnUpdate } = await import("../board/src/update");
      const Probe = ({ current }: { current: string }) => { useReloadOnUpdate("a", current); return null; };
      const root = createRoot(doc.createElement("div") as never);
      await act(async () => root.render(h(Probe, { current: "a" })));
      await act(async () => { vi.advanceTimersByTime(5 * 60_000); });
      await act(async () => root.render(h(Probe, { current: "b" })));
      await act(async () => { vi.advanceTimersByTime(QUIET_MS * 3); });
      expect(fetch).not.toHaveBeenCalled();
      expect(reload).not.toHaveBeenCalled();
      // left alone READ_MS since it came into view: then it reloads
      await act(async () => { vi.advanceTimersByTime(READ_MS); });
      await act(async () => { await vi.runOnlyPendingTimersAsync(); });
      expect(reload).toHaveBeenCalled();
      await act(async () => root.unmount());
    } finally { vi.useRealTimers(); }
  });
});

describe("the card revision an answer carries (T782 round 6)", () => {
  type M = Model & { answer: (id: string, text: string) => unknown; answerAll: (l: { id: string; text: string }[]) => unknown };
  const probe = async () => {
    const { useBoardModel } = await import("../board/src/model");
    const sent: Record<string, unknown>[] = [];
    let m: M | null = null;
    const Probe = ({ s }: { s: never }) => { m = useBoardModel({ tell: async (a: Record<string, unknown>) => { sent.push(a); return { ok: true }; } } as never, s, null) as never; return null; };
    const root = createRoot(doc.createElement("div") as never);
    return { sent, now: () => m!, show: async (s: never) => { await act(async () => root.render(h(Probe, { s }))); } };
  };
  it("is the one shown when the dialog opened, though the card changes under it; reopened, the new one", async () => {
    const { sent, now, show } = await probe();
    await show(board({ decide: [decide("D-T1w")] }, { cardRevs: { "D-T1w": "old" } }));
    await act(async () => now().setOpen("D-T1w"));
    await show(board({ decide: [decide("D-T1w")] }, { cardRevs: { "D-T1w": "new" } }));
    await act(async () => { now().answer("D-T1w", "Merge"); });
    expect(sent.at(-1)).toEqual({ kind: "answer", id: "D-T1w", text: "Merge", rev: "old" });
    await act(async () => now().setOpen(null));
    await act(async () => now().setOpen("D-T1w"));
    await act(async () => { now().answer("D-T1w", "Merge"); });
    expect(sent.at(-1)).toMatchObject({ rev: "new" });
  });
  it("goes with a pair's decide, not its look; an older server's state sends none", async () => {
    const { sent, now, show } = await probe();
    const pair = { decide: [decide("D-T1w")], look: [look("L1", "D-T1w")] };
    await show(board(pair, { cardRevs: { "D-T1w": "old" } }));
    await act(async () => now().setOpen("L1"));
    await show(board(pair, { cardRevs: { "D-T1w": "new" } }));
    await act(async () => { now().answerAll([{ id: "L1", text: "Good" }, { id: "D-T1w", text: "Merge" }]); });
    expect(sent.at(-1)).toEqual({ kind: "answers", answers: [{ id: "L1", text: "Good" }, { id: "D-T1w", text: "Merge", rev: "old" }] });
    await act(async () => now().setOpen(null));
    await show(board(pair));
    await act(async () => { now().answer("D-T1w", "Merge"); });
    expect(sent.at(-1)).toEqual({ kind: "answer", id: "D-T1w", text: "Merge" });
  });
});
