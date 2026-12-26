// @vitest-environment jsdom
// T957, the board page's half (the server's is test/t957-pairing.test.ts): Settings, with the approved phones and Remove.
import { createElement as h, act } from "../board/node_modules/react";
import { createRoot } from "../board/node_modules/react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Device = { id: string; name: string; added: string; seen: string; here: boolean };
let devices: Device[], fails: string, halfway: string, posts: any[]; // halfway: the error of a removal that was made
let root: ReturnType<typeof createRoot>, el: HTMLElement;

const screen = () => document.querySelector<HTMLElement>(".settings");
const rows = () => [...document.querySelectorAll<HTMLElement>(".settings [data-device]")];
const text = () => screen()?.textContent ?? "";
const button = (at: HTMLElement, name: string) => [...at.querySelectorAll("button")].find(b => b.textContent === name)!;
const settle = () => act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); await new Promise(r => setTimeout(r)); });
const press = async (b: HTMLElement) => { await act(async () => b.click()); await settle(); };
const escape = () => act(async () => { screen()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
async function open() {
  const m = await import("../board/src/settings/Settings");
  root = createRoot(el);
  await act(async () => root.render(h("div", null, h(m.SettingsButton), h(m.Settings))));
  el.querySelector("button")!.focus();
  await press(el.querySelector("button")!);
}

beforeEach(() => {
  vi.resetModules();
  const now = new Date().toISOString();
  devices = [{ id: "a", name: "iPhone, Safari", added: "2026-12-12T12:00:00Z", seen: now, here: false }, { id: "b", name: "Android phone, Chrome", added: now, seen: now, here: false }];
  fails = halfway = ""; posts = [];
  el = document.body.appendChild(document.createElement("div"));
  el.id = "root";
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
  vi.stubGlobal("fetch", async (at: string, init?: RequestInit) => {
    if (fails) return Response.json({ ok: false, error: fails }, { status: 500 });
    if (at === "/api/devices/remove") { const b = JSON.parse(String(init!.body)); posts.push(b); devices = devices.filter(d => d.id !== b.id); if (halfway) return Response.json({ ok: false, error: halfway }, { status: 500 }); }
    else if (at === "/api/computers/asking") return Response.json({ ok: true, projects: [], asking: [], ended: [] });
    else if (at !== "/api/devices") throw new Error("unexpected " + at);
    return Response.json({ ok: true, host: "laptop.example-tail.ts.net", devices });
  });
});
afterEach(async () => { await act(async () => root.unmount()); el.remove(); vi.unstubAllGlobals(); });

describe("Settings", () => {
  it("lists the approved phones, and how to connect another", async () => {
    await open();
    expect(rows().map(r => r.querySelector(".name")!.firstChild!.textContent)).toEqual(["iPhone, Safari", "Android phone, Chrome"]);
    expect(rows()[0]!.textContent).toMatch(/Approved on .*12.*Last here today/);
    expect(rows()[1]!.textContent).toContain("Approved today");
    expect(text()).toContain("ringmaster phone");
    expect(text()).toContain("https://laptop.example-tail.ts.net");
    expect(el.inert).toBe(true);
    await press(button(screen()!, "Close"));
    expect(screen()).toBeNull();
    expect(el.inert).toBe(false);
    expect(document.activeElement).toBe(el.querySelector("button"));
  });

  it("removes a phone once it's asked twice; Keep and Escape take the ask back", async () => {
    await open();
    await press(button(rows()[0]!, "Remove"));
    expect(posts).toEqual([]);
    await press(button(rows()[0]!, "Keep"));
    await press(button(rows()[0]!, "Remove"));
    await escape();
    expect(button(rows()[0]!, "Keep")).toBeUndefined();
    await press(button(rows()[0]!, "Remove"));
    await press(button(rows()[0]!, "Remove"));
    expect(posts).toEqual([{ id: "a" }]);
    expect(rows().map(r => r.dataset.device)).toEqual(["b"]);
    await escape();
    expect(screen()).toBeNull();
  });

  it("says when none is approved, why the list isn't here, and why one wasn't removed", async () => {
    devices = [];
    await open();
    expect(text()).toContain("No phone is approved yet");
    await escape();
    fails = "it broke";
    await press(el.querySelector("button")!);
    expect(screen()!.querySelector("[role=alert]")!.textContent).toContain("it broke");
    fails = ""; devices = [{ id: "a", name: "iPhone", added: "2026-12-12T12:00:00Z", seen: "2026-12-13T12:00:00Z", here: true }];
    await press(button(screen()!, "Try again"));
    expect(rows()[0]!.textContent).toContain("iPhone (this one)");
    fails = "not saved";
    await press(button(rows()[0]!, "Remove"));
    await press(button(rows()[0]!, "Remove"));
    expect(screen()!.querySelector("[role=alert]")!.textContent).toBe("not saved");
    expect(rows()).toHaveLength(1);
  });

  it("drops the row of a phone that was removed though its notifications weren't, and says so", async () => {
    halfway = "its notifications may go on";
    await open();
    await press(button(rows()[0]!, "Remove"));
    await press(button(rows()[0]!, "Remove"));
    expect(screen()!.querySelector("[role=alert]")!.textContent).toBe(halfway);
    expect(rows().map(r => r.dataset.device)).toEqual(["b"]);
  });
});
