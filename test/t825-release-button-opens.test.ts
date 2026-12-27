// @vitest-environment jsdom
// T825: Release… opens the release dialog when its version is the cut on offer, not when it is `releases.next` (the
// number all the unreleased lines would make together, which is past a ready version once a feature lands after it).
import fs from "node:fs";
import path from "node:path";
import { act, createElement } from "../board/node_modules/react";
import { createRoot } from "../board/node_modules/react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { releaseState } from "../core/release.mjs";
import { GREEN } from "../board/src/Release";
import { isCutVersion, releaseView } from "../board/src/release-lists";

const L = (text: string, release: string | null = null) => ({ text, release });
const tags = [{ tag: "v0.56.0" }];
const fix = L("Fix: A hold finds its card (T771)"), feature = L("Flow map (T790)"), shipped = L("Freeze (T757)", "v0.56.0");
/** The state the server sends for this plan, and the dialog's view of its cut (null: Release… is disabled). */
const of = (lines: object[], plan: object[]) => {
  const releases = releaseState(lines as never, tags, plan as never);
  return { releases, cut: releaseView(releases as never) };
};

describe("Release… opens the dialog for the cut on offer (T825)", () => {
  it("a ready version with features landed after it: it opens though `next` is past it (v0.56.1, the report)", () => {
    const { releases, cut } = of([feature, fix, shipped], [
      { version: "v0.56.1", items: ["T771"], status: "ready" }, { version: "v0.57.0", items: ["T790"], status: "planned" }]);
    expect(releases.next).toBe("v0.57.0");
    expect(cut?.version).toBe("v0.56.1");
    expect(isCutVersion("v0.56.1", cut)).toBe(true);
    expect(isCutVersion("0.56.1", cut)).toBe(true);
    // the later version and the shipped one have no dialog
    expect(isCutVersion("v0.57.0", cut)).toBe(false);
    expect(isCutVersion("v0.56.0", cut)).toBe(false);
  });
  it("a planned version opens, by its planned number too when the cut renumbers it", () => {
    const whole = of([feature, shipped], [{ version: "v0.57.0", items: ["T790"], status: "planned" }]);
    expect(isCutVersion("v0.57.0", whole.cut)).toBe(true);
    // its feature hasn't landed: the cut is the fix alone, v0.56.1, while the button's group is still v0.57.0
    const part = of([fix, shipped], [{ version: "v0.57.0", items: ["T771", "T790"], status: "planned" }]);
    expect(part.cut).toMatchObject({ planned: "v0.57.0", version: "v0.56.1" });
    expect(isCutVersion("v0.57.0", part.cut)).toBe(true);
    expect(isCutVersion("v0.56.1", part.cut)).toBe(true);
  });
  it("no cut (nothing planned has landed): nothing opens", () => {
    const { cut } = of([shipped], [{ version: "v0.57.0", items: ["T790"], status: "planned" }]);
    expect(cut).toBeNull();
    expect(isCutVersion("v0.57.0", cut)).toBe(false);
  });
});

describe("the press, on the whole board (T825)", () => {
  let close = async () => {};
  afterEach(() => close());
  /** The ideas sample, its ready v0.37.0 with `next` past it; Release… in the map's Release details */
  async function board(change: (releases: Record<string, unknown>) => void) {
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    const noop = () => {};
    class Observer { observe = noop; unobserve = noop; disconnect = noop; takeRecords = () => []; }
    Object.assign(globalThis, { ResizeObserver: Observer, IntersectionObserver: Observer });
    window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener: noop, removeEventListener: noop, addListener: noop, removeListener: noop, onchange: null, dispatchEvent: () => false })) as never;
    window.scrollTo = noop as never;
    globalThis.fetch = (async () => new Response("{}", { status: 500 })) as never;
    Element.prototype.scrollIntoView = noop;
    Object.assign(SVGElement.prototype, { getTotalLength: () => 100, getPointAtLength: (x: number) => ({ x, y: 0 }), getScreenCTM: () => ({ a: 1, e: 0, f: 0 }) }); // jsdom has none; the Flow map (T848: the opening view) measures by them
    (Element.prototype as unknown as { getAnimations: () => [] }).getAnimations = () => [];
    localStorage.clear();
    const { Ly1Board } = await import("../board/src/ly1/Board") as unknown as { Ly1Board: (p: object) => never };
    const state = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "../board/e2e/fixture/ideas.json"), "utf8"));
    change(state.releases);
    const api = new Proxy({ switching: null } as Record<string, unknown>, { get: (t, k) => (k in t ? t[k as string] : async () => ({})) });
    const host = document.createElement("div"); document.body.append(host);
    const root = createRoot(host);
    close = async () => { await act(async () => root.unmount()); host.remove(); };
    await act(async () => root.render(createElement(Ly1Board, { board: api, state, live: null, dark: false, onTheme: noop, updated: false })));
    await act(async () => { document.querySelector('[data-station="6"]')!.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    const button = document.querySelector<HTMLButtonElement>('.flow-panel [data-version="v0.37.0"] [data-release-open]')!;
    return { button, dialog: () => document.querySelector("[data-release-actions]") };
  }
  it("a ready version behind `next`: Release… is enabled, and its press opens the dialog", async () => {
    const { button, dialog } = await board(r => { r.next = "v0.38.0"; });
    expect(button.disabled).toBe(false);
    expect(button.classList.contains(GREEN)).toBe(true); // the dialog's own green (T626)
    expect(dialog()).toBeNull();
    await act(async () => { button.click(); });
    expect(dialog()?.getAttribute("data-release-actions")).toBe("ask");
    expect(dialog()?.textContent).toContain("Release v0.37.0");
  });
  it("while the version is releasing: disabled, still the green, its pill saying so; the planned one after it has none (T540, T626)", async () => {
    const { button, dialog } = await board(r => {
      const versions = r.versions as Record<string, unknown>[];
      versions[0]!.go = "2026-12-05T10:00:00.000Z";
      versions.push({ ...versions[0], version: "v0.38.0", go: undefined });
    });
    expect(button.disabled).toBe(true);
    expect(button.classList.contains(GREEN)).toBe(true);
    expect(document.querySelector('.flow-panel [data-version="v0.37.0"] [data-release-pill]')?.textContent).toBe("releasing");
    expect(document.querySelectorAll(".flow-panel [data-release-open]").length).toBe(1);
    await act(async () => { button.click(); });
    expect(dialog()).toBeNull();
  });
  it("no cut: Release… is disabled", async () => {
    const { button } = await board(r => { r.cut = null; });
    expect(button.disabled).toBe(true);
  });
});
