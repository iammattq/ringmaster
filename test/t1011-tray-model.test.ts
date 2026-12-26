// @vitest-environment jsdom
// T1011, the tray on the page's model (board/src/model.tsx): a permission prompt's whole command goes in with it, and a
// send stays the project's whose tray it is (security review 1, findings 1 and 5).
import { createElement as h, act } from "../board/node_modules/react";
import { createRoot } from "../board/node_modules/react-dom/client";
import { beforeEach, expect, it, vi } from "vitest";
import type { BoardState, Sign } from "../core/types";

const at = vi.hoisted(() => ({ now: "" }));
vi.mock("../board/src/api", async orig => ({ ...(await orig<typeof import("../board/src/api")>()), project: () => at.now, boardName: (x = at.now) => x || "p" }));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });

const LONG = "pnpm run release:notes -- --since last --format markdown --out notes.md && rm -rf ~/Projects/old";
const state = {
  project: { name: "p" }, answers: {}, todo: [], next: [], ids: { queued: {} }, work: { people: [] }, questions: [], cardRevs: { "D-1": "r1", "P-1": "r2" },
  queue: { decide: [{ id: "D-1", title: "Merge it?", q: "Merge it?", options: ["Merge", "Not now"] }], look: [], run: [{ id: "P-1", title: "eng1 asks: pnpm run release:notes…", what: "w", commands: [LONG], options: ["Allow", "Deny"], auto: "permission" }] },
} as unknown as BoardState;
const signOf = (items: object[]) => ({ payload: JSON.stringify({ items }) }) as Sign;
/** The tray with its panel open, and what is in it. */
async function opened(view: unknown) {
  const { Tray } = await import("../board/src/ly1/Tray");
  const box = document.createElement("div"), root = createRoot(box);
  await act(async () => root.render(h(Tray, { view, onTake() {}, async onSend() {}, onHush() {}, onPointed() {} } as never)));
  await act(async () => { box.querySelector<HTMLElement>(".tray-fab button")!.click(); });
  const got = { text: box.textContent!, command: box.querySelector("[data-tray-command]")?.textContent };
  await act(async () => root.unmount());
  return got;
}
type How = { hold?: (s: Sign, at: string) => void };
type M = { answer: (id: string, text: string) => Promise<boolean>; sendTray: () => Promise<void>; items: { id: string }[]; trayView: import("../board/src/stack/tray").TrayView };

async function model(fresh: () => Promise<BoardState | null>) {
  const { useBoardModel } = await import("../board/src/model");
  const sent: { kind: string }[] = [];
  let m: M | null = null;
  const tell = async (a: { kind: string; id: string; text: string }, _o: unknown, _r: unknown, how: How) => {
    sent.push(a);
    if (!how.hold) return { ok: true };
    how.hold(signOf([{ id: a.id, title: state.queue.run?.find(r => r.id === a.id)?.title ?? "Merge it?", words: a.text }]), at.now);
    return { ok: false, held: true };
  };
  let shown = state;
  const Probe = () => { m = useBoardModel({ tell, fresh } as never, shown, null) as never; return null; };
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(h(Probe)));
  return { sent, now: () => m!, show: (s: BoardState) => act(async () => { shown = s; root.render(h(Probe)); }), done: () => act(async () => root.unmount()) };
}
beforeEach(() => { at.now = `p${Math.random()}`; });

it("sends the tray's answers in one action", async () => {
  const { sent, now, done } = await model(async () => state);
  await act(async () => { await now().answer("D-1", "Merge"); });
  await act(async () => { await now().sendTray(); });
  expect(sent.map(a => a.kind)).toEqual(["answer", "answers"]);
  expect(now().trayView.entries).toEqual([]);
  await done();
});

it("is one tray at the bare address and by the project's name", async () => {
  const { tray } = await import("../board/src/stack/tray");
  at.now = "";
  const { now, show, done } = await model(async () => state);
  await act(async () => { await now().answer("D-1", "Merge"); });
  at.now = "p";
  await show({ ...state } as BoardState);
  expect(now().trayView.entries.map(e => e.key)).toEqual(["D-1"]);
  expect(now().items.map(i => i.id)).toEqual(["P-1"]);
  await act(async () => { tray.take("p", "D-1"); });
  await done();
});

it("says how many images go with an answer, and which one won't be sent", async () => {
  const entries = [{ key: "D-1", from: "", answers: [{ id: "D-1", text: "Merge", images: ["a", "b"] }], lines: [{ id: "D-1", words: "Merge" }] }, { key: "D-2", from: "", answers: [{ id: "D-2", text: "Merge" }], lines: [{ id: "D-2", words: "Merge" }] }];
  const { text } = await opened({ entries, notes: [], sending: false, stale: { "D-2": "It changed" } });
  expect(text).toContain("With 2 images");
  expect(text).toContain("It changed. This one won’t be sent.");
  expect(text).toContain("Approve it");
  expect(text).toContain("1 approval waits");
  expect(text).toContain("1 of 5");
});

it("opens at what a link names once: a panel closed since stays closed, and the keyboard stays put, when its project comes back", async () => {
  const { Tray } = await import("../board/src/ly1/Tray");
  const { createTray, entryOf, useTray } = await import("../board/src/stack/tray");
  const t = createTray(), box = document.body.appendChild(document.createElement("div")), root = createRoot(box);
  for (const p of ["a", "b"]) t.add(p, entryOf([{ id: p + "1", text: "Merge" }], signOf([{ id: p + "1", words: "Merge" }])));
  const On = ({ p }: { p: string }) => h(Tray, { view: useTray(p, t), onTake() {}, async onSend() {}, onHush() {}, onPointed: () => t.pointed(p) });
  const show = (p: string) => act(async () => root.render(h(On, { p })));
  const fab = () => box.querySelector<HTMLElement>(".tray-fab button")!, isOpen = () => fab().getAttribute("aria-expanded");
  const link = async (p: string) => {
    await show(p);
    await act(async () => { t.point(p, p + "1"); });
    expect([isOpen(), document.activeElement?.closest("[data-tray-item]")?.getAttribute("data-tray-item")]).toEqual(["true", p + "1"]);
    await act(async () => { fab().click(); });
    expect(isOpen()).toBe("false");
  };
  await link("a");
  await link("b");
  const head = fab();
  head.focus();
  for (const p of ["a", "b"]) { await show(p); expect([isOpen(), document.activeElement === head]).toEqual(["false", true]); }
  await link("a"); // the same link again still opens it
  await act(async () => root.unmount());
  box.remove();
});

it("sends nothing when another project is opened while the questions are read again, and keeps them in the first one's tray", async () => {
  const { tray } = await import("../board/src/stack/tray");
  const first = at.now;
  const { sent, now, done } = await model(async () => { at.now = "other"; return state; });
  await act(async () => { await now().answer("D-1", "Merge"); });
  await act(async () => { await now().sendTray(); });
  expect(sent.map(a => a.kind)).toEqual(["answer"]);
  expect(tray.view(first).entries.map(e => e.key)).toEqual(["D-1"]);
  expect(tray.view(first).notes.join()).toContain("Another project was opened");
  await done();
});

it("shows a permission prompt's whole command, which its title cuts short", async () => {
  const { now, done } = await model(async () => state);
  await act(async () => { await now().answer("P-1", "Allow"); });
  expect((await opened(now().trayView)).command).toBe(LONG);
  await done();
});

it("shows a question again when it changed while its answer waits in the tray", async () => {
  const { now, show, done } = await model(async () => state);
  await act(async () => { await now().answer("D-1", "Merge"); });
  expect(now().items.map(i => i.id)).toEqual(["P-1"]);
  await show({ ...state, cardRevs: { ...state.cardRevs, "D-1": "r9" } } as BoardState);
  expect(now().items.map(i => i.id)).toEqual(["D-1", "P-1"]);
  await done();
});
