// @vitest-environment jsdom
// T991, the board page's half (the server's is test/t991-computers.test.ts): Settings' Computers, a computer's page, and
// the steps to add one.
import { createElement as h, act } from "../board/node_modules/react";
import { createRoot } from "../board/node_modules/react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ComputersReply, JoinLineReply } from "../core/types";

const HOST = "studio.example-tail.ts.net";
let reply: ComputersReply, fails: string, line: JoinLineReply, asked: string[], phones: object[];
let root: ReturnType<typeof createRoot>, el: HTMLElement;

const screen = () => document.querySelector<HTMLElement>(".settings");
const text = () => screen()?.textContent ?? "";
const title = () => document.getElementById("settings-title")!.textContent;
const button = (name: string) => [...screen()!.querySelectorAll("button")].find(b => b.textContent === name)!;
const row = (id: string) => screen()!.querySelector<HTMLElement>(`button[data-computer="${id}"]`)!;
const failing = () => [...screen()!.querySelectorAll<HTMLElement>('[data-check][data-ok="false"]')];
const settle = () => act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); await new Promise(r => setTimeout(r)); });
const press = async (b: HTMLElement) => { await act(async () => b.click()); await settle(); };
const escape = () => act(async () => { screen()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
const unmet = (...bad: { id: string; why: string }[]) => { reply.checks = reply.checks.map(c => { const b = bad.find(x => x.id === c.id); return b ? { id: c.id, ok: false, why: b.why } : c; }); };
async function open() {
  const m = await import("../board/src/settings/Settings");
  root = createRoot(el);
  await act(async () => root.render(h("div", null, h(m.SettingsButton), h(m.Settings))));
  await press(el.querySelector("button")!);
}

beforeEach(() => {
  vi.resetModules();
  reply = {
    ok: true, computer: "studio", host: HOST,
    checks: [{ id: "tailscale", ok: true }, { id: "phone", ok: true }, { id: "passkey", ok: true }],
    computers: [
      { id: "pc", name: "PC", old: true, state: "busy", jobs: [{ line: "Tests: t1 · just started", project: "shop" }, { line: "Capture: t2 · waiting its turn", project: "app" }], projects: ["shop", "app"] },
      { id: "mac", name: "Mac", old: true, state: "unreachable", jobs: [], projects: [] },
    ],
  };
  line = { ok: true, line: "curl -fsSL https://example.test/join.sh  # linux" };
  fails = ""; asked = []; phones = [];
  el = document.body.appendChild(document.createElement("div"));
  el.id = "root";
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
  vi.stubGlobal("fetch", async (at: string) => {
    asked.push(at);
    if (at.startsWith("/api/devices")) return Response.json({ ok: true, host: HOST, devices: phones });
    if (fails) return Response.json({ ok: false, error: fails }, { status: 500 });
    if (at === "/api/computers") return Response.json(reply);
    if (at.startsWith("/api/computers?line=")) return Response.json(line);
    throw new Error("unexpected " + at);
  });
});
afterEach(async () => { await act(async () => root.unmount()); el.remove(); vi.unstubAllGlobals(); });

describe("Settings' Computers", () => {
  it("goes straight to the list once all three checks pass", async () => {
    await open();
    expect([...screen()!.querySelectorAll("h2")].map(e => e.textContent)).toEqual(["Phones", "Computers"]);
    expect(text()).not.toContain("Before you add a computer");
    expect(row("pc").textContent).toContain("Tests: t1 · just started, and 1 more");
    expect(row("pc").textContent).toContain("Set up the old way · shop, app");
    expect(row("pc").querySelector(".state")!.textContent).toBe("Busy");
    expect(row("mac").textContent).toContain("Nothing running");
    expect(row("mac").querySelector(".state")!.textContent).toBe("Can’t be reached");
    expect(button("Add a computer").hasAttribute("disabled")).toBe(false);
    expect(asked.filter(a => a.includes("line="))).toEqual([]); // no line is made until it's needed
  });

  it.each([
    ["tailscale", "Tailscale is off or signed out", "ringmaster phone"],
    ["phone", "No phone is approved yet", "scan the code"],
    ["passkey", "No passkey is saved yet", `https://${HOST}/keys`],
  ])("says what to do while the %s check isn't met, and takes it away once it is", async (id, why, fix) => {
    unmet({ id, why });
    await open();
    expect(text()).toContain("Before you add a computer");
    expect(failing().map(e => e.dataset.check)).toEqual([id]);
    expect(failing()[0]!.textContent).toContain(why);
    expect(failing()[0]!.textContent).toContain(fix);
    expect(button("Add a computer").hasAttribute("disabled")).toBe(true);
    expect(row("pc")).toBeTruthy();
    reply.checks = reply.checks.map(c => ({ id: c.id, ok: true }));
    await press(button("Check again"));
    expect(text()).not.toContain("Before you add a computer");
    expect(button("Add a computer").hasAttribute("disabled")).toBe(false);
  });

  it("shows the command a check brings instead of its usual one", async () => {
    reply.checks[0] = { id: "tailscale", ok: false, why: "Tailscale Funnel is on", fix: { say: "It turns Funnel off:", run: "tailscale serve --bg 4777" } };
    await open();
    expect(failing()[0]!.textContent).toMatch(/Run this on studio. It turns Funnel off:.*tailscale serve --bg 4777/);
    expect(failing()[0]!.textContent).not.toContain("ringmaster phone");
  });

  it("asks afresh when Check again is pressed while an older answer is on its way", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      unmet({ id: "phone", why: "No phone is approved yet" });
      await open();
      const answers = fetch, old = structuredClone(reply);
      let arrive = () => {};
      vi.stubGlobal("fetch", () => new Promise(r => { arrive = () => r(Response.json(old)); }));
      await act(async () => { vi.advanceTimersByTime(30_000); }); // the page asks by itself
      vi.stubGlobal("fetch", answers);
      reply.checks = reply.checks.map(c => ({ id: c.id, ok: true }));
      await press(button("Check again"));
      expect(button("Checking…").hasAttribute("disabled")).toBe(true);
      arrive(); await settle();
      expect(failing()).toEqual([]);
    } finally { vi.useRealTimers(); }
  });

  it("lists a phone that was approved meanwhile once its check passes", async () => {
    unmet({ id: "phone", why: "No phone is approved yet" });
    await open();
    expect(screen()!.querySelector("[data-device]")).toBeNull();
    phones = [{ id: "a", name: "iPhone", added: "2026-12-12T12:00:00Z", seen: "2026-12-12T12:00:00Z", here: false }];
    reply.checks = reply.checks.map(c => ({ id: c.id, ok: true }));
    await press(button("Check again"));
    expect(screen()!.querySelector("[data-device]")).toBeTruthy();
  });

  it("asks again once a phone is removed, since a computer can't be added without one", async () => {
    phones = [{ id: "a", name: "iPhone", added: "2026-12-12T12:00:00Z", seen: "2026-12-12T12:00:00Z", here: false }];
    await open();
    phones = []; unmet({ id: "phone", why: "No phone is approved yet" });
    const remove = () => [...screen()!.querySelector("[data-device]")!.querySelectorAll("button")].find(b => b.textContent === "Remove")!;
    await press(remove()); await press(remove());
    expect(button("Add a computer").hasAttribute("disabled")).toBe(true);
  });

  it("sends nobody to an address the board doesn't have", async () => {
    unmet({ id: "tailscale", why: "The board has no Tailscale address yet" }, { id: "passkey", why: "No passkey is saved yet" });
    reply.host = "";
    await open();
    expect(text()).not.toContain("https:///keys");
    expect(failing()[1]!.textContent).toContain("Put Tailscale right first");
  });

  it("says why the list isn't here, and asks again", async () => {
    fails = "it broke";
    await open();
    expect(screen()!.querySelector("[role=alert]")!.textContent).toContain("it broke");
    fails = "";
    await press(button("Try again"));
    expect(screen()!.querySelector("[role=alert]")).toBeNull();
    expect(row("pc")).toBeTruthy();
  });

  it("opens a computer's page; Back and Escape return to the list, then close", async () => {
    await open();
    await press(row("pc"));
    expect(title()).toBe("PC");
    for (const t of ["set up the old way", "Tests: t1 · just started", "Capture: t2 · waiting its turn", "shop", "app"]) expect(text()).toContain(t);
    expect(document.activeElement).toBe(screen());
    await press(button("Settings"));
    expect(title()).toBe("Settings");
    await press(row("mac"));
    expect(title()).toBe("Mac");
    for (const t of ["It doesn’t answer", "Nothing is running", "No project uses it yet"]) expect(text()).toContain(t);
    await escape();
    expect(title()).toBe("Settings");
    await escape();
    expect(screen()).toBeNull();
  });
});

describe("Add a computer", () => {
  it("shows the steps and the line for its system, and ends waiting for the computer", async () => {
    await open();
    await press(button("Add a computer"));
    expect(title()).toBe("Add a computer");
    expect([...screen()!.querySelectorAll(".steps h2")].map(e => e.textContent)).toEqual(["1. Put it on Tailscale", "2. Paste this line in a terminal there", "3. Type its code and approve it on your phone"]);
    expect(screen()!.querySelector(".steps .add-project-runs")!.textContent).toContain("curl -fsSL https://example.test/join.sh  # linux");
    expect(screen()!.querySelector('.steps .add-project-runs button[aria-label*="opy"], .steps .add-project-runs button')).toBeTruthy();
    expect(screen()!.querySelector("[data-waiting]")!.textContent).toMatch(/Waiting for the computer.*come next/);
    line = { ok: true, line: "curl mac" };
    await press([...screen()!.querySelectorAll<HTMLElement>("button, [role=radio], label")].find(b => b.textContent === "Mac")!);
    expect(text()).toContain("curl mac");
    expect(asked.filter(a => a.includes("line="))).toEqual(["/api/computers?line=linux", "/api/computers?line=mac"]);
    await escape();
    expect(title()).toBe("Settings");
  });

  it("says why there's no line and how to put it right, and tries again", async () => {
    line = { ok: false, error: "no release has this script", fix: "ringmaster update" };
    await open();
    await press(button("Add a computer"));
    const alert = screen()!.querySelector(".steps [role=alert]")!;
    expect(alert.textContent).toContain("no release has this script");
    expect(alert.textContent).toContain("ringmaster update");
    line = { ok: true, line: "curl it" };
    await press(button("Try again"));
    expect(text()).toContain("curl it");
  });
});
