// @vitest-environment jsdom
// T989, the board page's half (the server's is test/t989-remove-computer.test.ts): Remove on an added computer's page, what
// it says while studio can still get in or can't tell, and once it's removed.
import { createElement as h, act } from "../board/node_modules/react";
import { createRoot } from "../board/node_modules/react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Computer, ComputersReply } from "../core/types";

let reply: ComputersReply, told: { to: string; body: any }[], refuses: string, devices: number;
let root: ReturnType<typeof createRoot>, el: HTMLElement;

const screen = () => document.querySelector<HTMLElement>(".settings")!;
const text = () => screen().textContent ?? "";
const title = () => document.getElementById("settings-title")!.textContent;
const button = (name: string) => [...screen().querySelectorAll("button")].find(b => b.textContent === name)!;
const row = (id: string) => screen().querySelector<HTMLElement>(`button[data-computer="${id}"]`)!;
const card = () => screen().querySelector<HTMLElement>("[data-remove]");
const left = () => screen().querySelector("[data-active]")?.textContent;
const settle = () => act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); await new Promise(r => setTimeout(r)); });
const press = async (b: HTMLElement) => { await act(async () => b.click()); await settle(); };
const workshop = (over: Partial<Computer> = {}): Computer => ({ id: "n1", name: "workshop", state: "ready", jobs: [], projects: ["shop"], ...over });
async function see(over?: Partial<Computer>) {
  reply.computers.push(workshop(over));
  const m = await import("../board/src/settings/Settings");
  root = createRoot(el);
  await act(async () => root.render(h("div", null, h(m.SettingsButton), h(m.Settings))));
  await press(el.querySelector("button")!);
  await press(row("n1"));
}

beforeEach(() => {
  vi.resetModules();
  reply = {
    ok: true, computer: "studio", host: "studio.example-tail.ts.net", checks: [{ id: "tailscale", ok: true }, { id: "phone", ok: true }, { id: "passkey", ok: true }],
    computers: [{ id: "pc", name: "PC", old: true, state: "ready", jobs: [], projects: ["shop"] }],
  };
  told = []; refuses = ""; devices = 0;
  el = document.body.appendChild(document.createElement("div"));
  el.id = "root";
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
  vi.stubGlobal("fetch", async (at: string, init?: RequestInit) => {
    if (init?.method === "POST") {
      told.push({ to: at, body: JSON.parse(String(init.body)) });
      if (refuses) return Response.json({ ok: false, error: refuses }, { status: 404 });
      reply.computers = [reply.computers[0]!, workshop({ state: "removing", tried: "not yet" })];
      return Response.json({ ok: true });
    }
    if (at.startsWith("/api/devices")) { devices++; return Response.json({ ok: true, host: "", devices: [] }); }
    if (at === "/api/computers/asking") return Response.json({ ok: true, projects: [], asking: [], ended: [] });
    if (at === "/api/computers") return Response.json(reply);
    throw new Error("unexpected " + at);
  });
});
afterEach(async () => { await act(async () => root.unmount()); el.remove(); vi.unstubAllGlobals(); });

describe("Remove on an added computer's page", () => {
  it("asks first; Keep it and Escape send nothing and stay on the page", async () => {
    await see();
    await press(button("Remove workshop"));
    expect(card()!.textContent).toContain("Remove workshop?studio stops sending it work now. Any job there ends. You then run one line on workshop to delete shop’s code.");
    expect(document.activeElement).toBe(card());
    await press(button("Keep it"));
    expect(card()).toBeNull();
    expect(document.activeElement).toBe(button("Remove workshop"));
    await press(button("Remove workshop"));
    await act(async () => { card()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect([card(), title(), told.length]).toEqual([null, "workshop", 0]);
  });

  it("removes it, ends no browser unless it's ticked, and shows what's left", async () => {
    await see({ browsers: [{ id: "b1", name: "Linux, Chrome" }] });
    await press(button("Remove workshop"));
    expect(card()!.textContent).toContain("Also stop its browser opening this boardLinux, Chrome");
    await press(button("Remove"));
    expect(told).toEqual([{ to: "/api/computers/remove", body: { id: "n1", browsers: [] } }]);
    expect(title()).toBe("One step left on workshop");
    expect(left()).toContain("studio is trying now");
    expect(text()).toContain("sudo ringmaster-computer remove");
  });

  it("ends the ticked browser too, and asks for the phones again", async () => {
    await see({ browsers: [{ id: "b1", name: "Linux, Chrome" }, { id: "b2", name: "Linux, Firefox" }] });
    const before = devices;
    await press(button("Remove workshop"));
    await press(card()!.querySelectorAll<HTMLElement>("input, [role=checkbox]")[1]!);
    await press(button("Remove"));
    expect(told[0]!.body).toEqual({ id: "n1", browsers: ["b2"] });
    expect(devices).toBe(before + 1);
  });

  it("says why it couldn't, and can be pressed again", async () => {
    await see();
    refuses = "That didn’t work";
    await press(button("Remove workshop"));
    await press(button("Remove"));
    expect(card()!.textContent).toContain(refuses);
    expect(button("Remove").disabled).toBe(false);
  });

  it("isn't offered for today's PC", async () => {
    await see();
    await press(button("Settings"));
    await press(row("pc"));
    expect(title()).toBe("PC");
    expect(button("Remove PC")).toBeUndefined();
  });
});

describe("a computer being removed", () => {
  it.each([
    ["in", "It still can. studio tries again every minute"],
    ["off", "studio can’t reach workshop, so it can’t tell. Turn it on"],
    ["key", "studio can’t use its own key for jobs, ~/.ssh/ringmaster_jobs, so it can’t tell."],
    ["refused", "workshop refused it once. studio tries once more in a minute"],
  ] as const)("says what the last try found: %s", async (tried, says) => {
    await see({ state: "removing", tried });
    expect(screen().querySelectorAll("[data-active]")).toHaveLength(1);
    expect(left()).toContain("studio can’t get in" + says);
    expect(text()).toContain("on Tailscale’s Machines page");
    expect(text()).toContain("Change any password or key shop’s code holds");
    expect(button("Remove workshop")).toBeUndefined();
    await press(button("Back to Computers"));
    expect(row("n1").querySelector(".state")!.textContent).toBe("Removing");
  });

  it("names the job being stopped, all its projects and a browser that can still open the board", async () => {
    await see({ state: "removing", tried: "in", projects: ["shop", "app"], jobs: [{ line: "Tests: t1" }, { line: "Build: t2" }], browsers: [{ id: "b1", name: "Linux, Chrome" }] });
    for (const t of ["Stopping Tests: t1, and 1 more", "Its own copy of shop and app is still there", "the code of shop and app holds", "Remove Linux, Chrome under Phones"]) expect(text()).toContain(t);
  });

  it("turns into the removed page by itself, which says to run the undo if it wasn't: from here a stopped server looks the same", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      await see({ state: "removing", tried: "refused" });
      const gone = { id: "n1", name: "workshop", at: new Date().toISOString(), answers: false };
      reply.computers.pop(); reply.removed = [gone];
      await act(async () => { vi.advanceTimersByTime(10_000); }); await settle();
      expect(title()).toBe("workshop is removed");
      expect(text()).toContain("Tried just now, with workshop on");
      expect(text()).toContain("studio can’t get in.");
      expect(text()).toContain("studio can’t see workshop’s disk");
      expect(screen().querySelector("[data-active]")).toBeNull();
      expect(text()).toContain("Its server for jobs is off, but it may only be stopped. If you haven’t run this there yet");
      expect(text()).toContain("sudo ringmaster-computer remove");
      reply.removed = [{ ...gone, answers: true }];
      await act(async () => { vi.advanceTimersByTime(30_000); }); await settle();
      expect(text()).toContain("Its server for jobs still answers, though it refuses studio. If you haven’t run this there yet");
      await press(button("Back to Computers"));
      expect(title()).toBe("Settings");
      expect(row("n1")).toBeNull();
      // whoever is in the list by then still gets the line to run
      const note = screen().querySelector("[data-removed=n1]")!.textContent;
      for (const t of ["workshop is removed", "Its server for jobs still answers", "sudo ringmaster-computer remove"]) expect(note).toContain(t);
    } finally { vi.useRealTimers(); }
  });

  it("speaks of no project's code on a Mac, which never got any", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      await see({ name: "mini", bare: true, projects: ["shop"] });
      await press(button("Remove mini"));
      expect(card()!.textContent).toContain("You then run one line on mini to delete what joining set up.");
      await press(button("Keep it")); await press(button("Settings"));
      reply.computers[1] = workshop({ name: "mini", bare: true, state: "removing", tried: "in" });
      await act(async () => { vi.advanceTimersByTime(30_000); }); await settle();
      await press(row("n1"));
      expect(text()).toContain("What joining set up is still there until you run the line below.");
      expect(text()).toContain("That cuts it off from your devices. No project’s code was sent there.");
      expect(text()).not.toMatch(/shop|Change any password/);
      reply.computers.pop(); reply.removed = [{ id: "n1", name: "mini", at: new Date().toISOString(), answers: false, bare: true }];
      await act(async () => { vi.advanceTimersByTime(10_000); }); await settle();
      expect(text()).toContain("The terminal there says whether what joining set up is gone.");
    } finally { vi.useRealTimers(); }
  });
});
