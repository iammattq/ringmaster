// @vitest-environment jsdom
// T1033, the approvals' green button beside the + (board/src/ly1/Tray.tsx): it is there while an approval waits, opens them
// in a panel and closes it in each way, goes with the last one, and never hides a line about something that wasn't sent.
import { createElement as h, act } from "../board/node_modules/react";
import { createRoot } from "../board/node_modules/react-dom/client";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DocView } from "../board/src/DocView";
import { Tray } from "../board/src/ly1/Tray";
import { createTray, entryOf, useTray, type TrayAnswer, type TrayGuard } from "../board/src/stack/tray";
import type { BoardState, Sign } from "../core/types";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });

const signOf = (items: object[]) => ({ payload: JSON.stringify({ items }) }) as Sign;
const entry = (id: string) => entryOf([{ id, text: "Merge" }], signOf([{ id, title: `Merge ${id}?`, words: "Merge" }]));
/** The board as a send reads it again: the questions it still asks, and the answers its touch signs. */
const board = (ids: string[], error = "", signed: object[] = []) => ({
  fresh: async () => ({ queue: { decide: ids.map(id => ({ id, q: id })), look: [] }, answers: {}, cardRevs: {} }) as unknown as BoardState,
  act: async (answers: readonly TrayAnswer[], g: TrayGuard) => {
    const items = answers.map(a => ({ id: a.id, title: `Merge ${a.id}?`, words: a.text })), why = error || g.sign(signOf(items)) || await g.touched();
    if (!why) signed.push(...items);
    return why ? { ok: false, error: why } : { ok: true };
  },
});
const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel);
const until = async (what: string, f: () => boolean) => {
  for (let i = 0; i < 100 && !f(); i++) await act(async () => { await new Promise(r => setTimeout(r, 20)); });
  expect(f(), what).toBe(true);
};
const click = (el: Element | null) => act(async () => { (el as HTMLElement).click(); });
const key = (el: Element | null, k: string) => act(async () => { el!.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
const down = (el: Element) => act(async () => { el.dispatchEvent(new Event("pointerdown", { bubbles: true })); });
const button = () => $<HTMLButtonElement>(".tray-fab button"), panel = () => $(".tray");
const open = () => panel()?.dataset.open === "true";

let done: (() => Promise<void>) | undefined;
afterEach(async () => { await done?.(); done = undefined; });

/** The tray on a page with For you's bar beside it; `send` is what one touch does. */
async function page(ids: string[], send: (t: ReturnType<typeof createTray>) => Promise<void> = async () => {}) {
  const t = createTray(), box = document.body.appendChild(document.createElement("div")), root = createRoot(box);
  for (const id of ids) t.add("p", entry(id));
  const On = () => h("div", null, h("button", { className: "fy-bar" }, "For you"), h("p", { id: "elsewhere" }, "The page"),
    h(Tray, { view: useTray("p", t), onTake: k => t.take("p", k), onSend: () => send(t), onHush: () => t.hush("p"), onPointed: () => t.pointed("p") }));
  await act(async () => root.render(h(On)));
  done = async () => { await act(async () => root.unmount()); box.remove(); };
  return t;
}

describe("the button", () => {
  it("is there only while an approval waits, closed, and says how many", async () => {
    const t = await page([]);
    expect([button(), panel()]).toEqual([null, null]);
    await act(async () => { t.add("p", entry("D-1")); });
    expect(button()!.getAttribute("aria-label")).toBe("1 approval waits for your key");
    expect(button()!.textContent).toBe("");
    expect([button()!.getAttribute("aria-expanded"), panel()]).toEqual(["false", null]);
    expect($("[data-tray-said]")!.textContent).toBe("Added to the tray: 1 of 5 wait for your key");
    await act(async () => { t.add("p", entry("D-2")); });
    expect(button()!.getAttribute("aria-label")).toBe("2 approvals wait for your key");
    expect(panel()).toBeNull();
  });

  it("opens the panel under a heading, with the keyboard in it", async () => {
    await page(["D-1", "D-2"]);
    await click(button());
    expect([open(), button()!.getAttribute("aria-expanded")]).toEqual([true, "true"]);
    expect(button()!.getAttribute("aria-controls")).toBe(panel()!.id);
    expect($(".tray h2")!.textContent).toBe("2 approvals wait for your key");
    expect($(".tray-head")!.textContent).toContain("2 of 5");
    expect($(".tray-foot button")!.textContent).toBe("Approve all 2 with one touch");
    expect($(".tray-foot")!.textContent).toContain("a reload empties it");
    expect(document.activeElement).toBe(panel());
  });

  it.each<[string, () => Promise<void>]>([
    ["its X", () => click($(".tray-x"))],
    ["Escape in the panel", () => key(panel(), "Escape")],
    ["Escape on the button", () => key(button(), "Escape")],
    ["the button again", () => click(button())],
  ])("closes by %s, and keeps what waits", async (_, close) => {
    const t = await page(["D-1"]);
    await click(button());
    await down($(".tray-row")!);
    expect(open(), "a press inside leaves it open").toBe(true);
    await close();
    await until("the panel is gone", () => !panel());
    expect(button()!.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(button());
    expect(t.view("p").entries.map(e => e.key)).toEqual(["D-1"]);
    await click(button());
    expect(open()).toBe(true);
  });

  it("stays through a press outside (T1052)", async () => {
    await page(["D-1"]);
    await click(button());
    await down($("#elsewhere")!);
    await click($("#elsewhere")); // the press's own end
    expect(open()).toBe(true);
  });

  it("takes no press while its panel fades out, and takes them again when opened", async () => {
    await page(["D-1"]);
    await click(button());
    const leaving = panel()!;
    await until("it has faded in", () => leaving.style.opacity === "1");
    const faded: [boolean, string][] = [];
    await act(async () => {
      $(".tray-x")!.click();
      for (let i = 0; i < 100 && leaving.isConnected; i++) { faded.push([+leaving.style.opacity > 0.5, leaving.style.pointerEvents]); await new Promise(r => setTimeout(r, 5)); }
    });
    expect(faded.some(([seen, takes]) => seen && takes === "none"), `off while it can still be seen (${JSON.stringify(faded)})`).toBe(true);
    await click(button());
    await until("it can be pressed again", () => !!panel() && panel()!.style.pointerEvents !== "none");
    expect(open()).toBe(true);
  });

  it("stays with only approvals that can't be sent, and says that none waits for the key", async () => {
    const box = document.body.appendChild(document.createElement("div")), root = createRoot(box);
    done = async () => { await act(async () => root.unmount()); box.remove(); };
    await act(async () => root.render(h(Tray, { view: { entries: [entry("D-1")], notes: [], sending: false, stale: { "D-1": "It changed" } }, onTake() {}, async onSend() {}, onHush() {}, onPointed() {} } as never)));
    expect(button()!.getAttribute("aria-label")).toBe("No approvals wait for your key");
    await click(button());
    expect($(".tray h2")!.textContent).toBe("No approvals wait for your key");
    expect($(".tray-row")!.textContent).toContain("It changed. This one won’t be sent.");
    expect($<HTMLButtonElement>(".tray-foot button")!.disabled).toBe(true);
  });

  it("leaves Escape to the page while it is closed", async () => {
    await page(["D-1"]);
    const heard = vi.fn();
    document.addEventListener("keydown", heard);
    await key(button(), "Escape");
    expect(heard).toHaveBeenCalledTimes(1);
    await click(button());
    await key(panel(), "Escape");
    expect(heard).toHaveBeenCalledTimes(1);
    document.removeEventListener("keydown", heard);
  });
});

describe("the last one", () => {
  it("goes with the panel and the button on its Take out, and the keyboard goes to For you; the next finds it closed", async () => {
    const t = await page(["D-1", "D-2"]);
    await click(button());
    await click($("[data-tray-item='D-1'] button"));
    expect([open(), document.activeElement]).toEqual([true, $("[data-tray-item='D-2'] button")]);
    await click($("[data-tray-item='D-2'] button"));
    expect(document.activeElement).toBe($(".fy-bar"));
    await until("both are gone", () => !panel() && !button());
    await act(async () => { t.add("p", entry("D-3")); });
    expect([!!button(), panel()]).toEqual([true, null]);
  });

  it("goes with the panel and the button on a send, which signs exactly the lines shown", async () => {
    const signed: { title: string; words: string }[] = [];
    await page(["D-1", "D-2"], async t => { await t.send("p", board(["D-1", "D-2"], "", signed)); });
    await click(button());
    const shown = [...document.querySelectorAll(".tray-line")].map(l => [l.querySelector("p")!.textContent, l.querySelector("[data-tray-words]")!.textContent]);
    await click($(".tray-foot button"));
    await until("both are gone", () => !panel() && !button());
    expect(signed.map(i => [i.title, `“${i.words}”`])).toEqual(shown);
    expect(shown).toHaveLength(2);
    expect(document.activeElement).toBe($(".fy-bar"));
  });
});

describe("a line about something that wasn't sent", () => {
  const LINE = "The key wasn’t touched. Nothing was sent.";
  it("shows by itself with the panel closed, until it is dismissed", async () => {
    const t = await page(["D-1"]);
    await act(async () => { await t.send("p", board(["D-1"], LINE)); });
    expect([open(), $(".tray-notes")!.textContent, $(".tray-list")]).toEqual([false, LINE, null]);
    expect($("[data-tray-told]")!.textContent).toBe(LINE);
    await down($("#elsewhere")!);
    expect(panel(), "a press outside leaves it").not.toBeNull();
    await click(button());
    expect([open(), $(".tray-notes")!.textContent]).toEqual([true, LINE]);
    await click($(".tray-x"));
    expect([open(), $(".tray-notes")!.textContent]).toEqual([false, LINE]);
    await click($(".notice-x"));
    await until("the line is gone", () => !panel());
    expect(document.activeElement).toBe(button());
  });

  it("shows with nothing left to approve, once the button has gone, and has the keyboard", async () => {
    await page(["D-1"], async t => { await t.send("p", board([])); });
    await click(button());
    await click($(".tray-foot button"));
    await until("the button is gone", () => !button());
    expect([open(), $(".tray-list")]).toEqual([false, null]);
    expect($(".tray-notes")!.textContent).toContain("Merge D-1?");
    expect(document.activeElement).toBe(panel());
    await click($(".notice-x"));
    await until("the line is gone", () => !panel());
    expect(document.activeElement).toBe($(".fy-bar"));
  });
});

it("a link to what waits opens the panel at it", async () => {
  const t = await page(["D-1", "D-2"]);
  await act(async () => { t.point("p", "D-2"); });
  expect([open(), document.activeElement?.closest("[data-tray-item]")?.getAttribute("data-tray-item")]).toEqual([true, "D-2"]);
});

it("a document's foot on the phone says how tall it is as it grows, and nothing once it has gone", async () => {
  const was = { matchMedia: globalThis.matchMedia, ResizeObserver: globalThis.ResizeObserver }, seen: (() => void)[] = [];
  let tall = 64;
  Object.assign(globalThis, { matchMedia: (q: string) => ({ matches: /coarse/.test(q), addEventListener() {}, removeEventListener() {} }), ResizeObserver: class { constructor(f: () => void) { seen.push(f); } observe() {} disconnect() {} } });
  const height = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(() => tall), scroll = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  const box = document.body.appendChild(document.createElement("div")), root = createRoot(box);
  done = async () => { await act(async () => root.unmount()); box.remove(); height.mockRestore(); scroll.mockRestore(); Object.assign(globalThis, was); };
  const doc = { slug: "d", subject: "D", draft: false, intro: "", error: "", groups: [], open: [], rules: [{ name: "one", group: "", text: "A rule.", ends: "", from: [] }] };
  await act(async () => root.render(h(DocView, { doc, phone: true, pressed: false, at: { current: 0 }, project: "p", rule: null, onRule() {}, sending: { state: { next: [], todo: [], inReview: [], team: [], done: [], questions: [], ideas: [], queue: { decide: [], look: [], run: [] }, answers: {} }, send: async () => ({ ok: true }), see() {} }, onClose() {} } as never)));
  const said = () => document.documentElement.style.getPropertyValue("--rm-doc-foot-h");
  expect(said()).toBe("");
  await click($("[data-rule-words]"));
  expect([!!$(".rm-doc-foot[data-phone]"), said()]).toEqual([true, "64px"]);
  tall = 210;
  await click([...document.querySelectorAll(".rm-doc-foot button")].find(b => b.textContent === "Ask")!);
  await act(async () => { for (const f of seen) f(); });
  expect([!!$("[data-rule-box=ask]"), said()]).toEqual([true, "210px"]);
  await click($("[aria-label='Never mind']"));
  expect([$(".rm-doc-foot"), said()]).toEqual([null, ""]);
});

describe("its look", () => {
  const css = readFileSync("board/src/ly1/board.css", "utf8"), sheet = readFileSync("board/src/styles.css", "utf8");
  it("is the + button's size, in levain's success colours", () => {
    expect(css).toMatch(/\.tray-fab \{[^}]*width: var\(--rm-round\); height: var\(--rm-round\)/);
    expect(css).toMatch(/\.tray-fab button \{[^}]*background: var\(--color-success-bg\); color: var\(--color-success-fg\)/);
  });
  it("hides with the other round buttons over a document's foot, but a line doesn't", () => {
    expect(sheet).toMatch(/:has\(\.rm-doc-foot\[data-phone\]\) :is\([^)]*\.tray-fab\) \{ visibility:hidden/);
    expect(sheet).not.toMatch(/\.tray\[data-open/);
    expect(css).toMatch(/:has\(\.rm-doc-foot\[data-phone\]\) \{ --tray-bottom: calc\(var\(--rm-doc-foot-h, 5rem\) \+ var\(--spacing-sm\) \+ var\(--rm-keyboard, 0px\)\)/);
  });
});
