// @vitest-environment jsdom
// T991, the board page's half (the server's is test/t991-computers.test.ts): Settings' Computers, a computer's page, and
// the steps to add one.
import fs from "node:fs";
import { createElement as h, act } from "../board/node_modules/react";
import { createRoot } from "../board/node_modules/react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ComputersReply, JoinLineReply } from "../core/types";

const HOST = "studio.example-tail.ts.net";
let reply: ComputersReply, fails: string, line: JoinLineReply, asked: string[], phones: object[], told: { to: string; body: any }[], refuses: string;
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
  fails = ""; asked = []; phones = []; told = []; refuses = "";
  el = document.body.appendChild(document.createElement("div"));
  el.id = "root";
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
  vi.stubGlobal("fetch", async (at: string, init?: RequestInit) => {
    if (init?.method === "POST") { told.push({ to: at, body: JSON.parse(String(init.body)) }); return Response.json(refuses ? { ok: false, error: refuses } : { ok: true }, { status: refuses ? 400 : 200 }); }
    asked.push(at);
    if (at.startsWith("/api/devices")) return Response.json({ ok: true, host: HOST, devices: phones });
    if (at === "/api/computers/asking") return Response.json({ ok: true, projects: [], asking: [], ended: [] });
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
  const steps = () => [...screen()!.querySelectorAll(".steps h2")].map(e => e.textContent);
  const system = (name: string) => [...screen()!.querySelectorAll<HTMLElement>("button, [role=radio], label")].find(b => b.textContent === name)!;
  const made = () => asked.filter(a => a.includes("line="));

  it("leads with the installer on Linux, and the name to look for there, and ends waiting for the computer (T1056)", async () => {
    await open();
    await press(button("Add a computer"));
    expect(title()).toBe("Add a computer");
    expect(steps()).toEqual(["1. Paste this line in a terminal there", `2. Look for ${reply.host.split(".")[0]}`, "3. Type its code and approve it on your phone"]);
    expect(screen()!.querySelector(".steps .add-project-runs")!.textContent).toContain("curl -fsSL https://raw.githubusercontent.com/iammattq/ringmaster/main/install.sh | bash -s -- --add");
    expect(screen()!.querySelector(".steps .add-project-runs button")).toBeTruthy();
    expect(text()).toContain(`Check that it’s ${reply.host}.`);
    expect(screen()!.querySelector("[data-waiting]")!.textContent).toContain("Waiting for a computer to ask");
    expect(made()).toEqual([]); // the other line isn't made until it's asked for
    await escape();
    expect(title()).toBe("Settings");
  });

  it("keeps the line made for this board, second on Linux and the only one on a Mac", async () => {
    await open();
    await press(button("Add a computer"));
    await press(button("Use a line made for this board"));
    const old = ["1. Put it on Tailscale", "2. Paste this line in a terminal there", "3. Type its code and approve it on your phone"];
    expect(steps()).toEqual(old);
    expect(screen()!.querySelector(".steps .add-project-runs")!.textContent).toContain("curl -fsSL https://example.test/join.sh  # linux");
    line = { ok: true, line: "curl mac" };
    await press(system("Mac"));
    expect([steps(), text().includes("curl mac")]).toEqual([old, true]);
    expect(button("Use the install line")).toBeUndefined();
    expect(made()).toEqual(["/api/computers?line=linux", "/api/computers?line=mac"]);
    await press(system("Linux")); await press(button("Use the install line"));
    expect(text()).toContain("bash -s -- --add");
  });

  it("says why there's no line and how to put it right, and tries again", async () => {
    line = { ok: false, error: "no release has this script", fix: "ringmaster update" };
    await open();
    await press(button("Add a computer"));
    const alert = () => screen()!.querySelector(".steps [role=alert]")?.textContent;
    expect(alert()).toBeUndefined(); // the installer's line needs nothing from this board
    // where install.sh sends the person whose board gave it no line
    expect(fs.readFileSync("install.sh", "utf8")).toContain('open Settings on your board, press Add a computer, then \\"Use a line made for this board\\": it shows the reason');
    await press(button("Use a line made for this board"));
    expect(alert()).toContain("no release has this script");
    expect(alert()).toContain("ringmaster update");
    await press(system("Mac"));
    expect(alert()).toContain("no release has this script");
    line = { ok: true, line: "curl it" };
    await press(button("Try again"));
    expect(text()).toContain("curl it");
  });
});

describe("an added computer's page", () => {
  const OK = { suite: { ok: true }, build: { ok: true }, capture: { ok: true } };
  const workshop = (over: object = {}) => ({ id: "n1", name: "workshop", state: "ready", jobs: [], projects: ["shop"], trial: { threads: 12, memory: 32, kinds: OK }, kinds: { suite: 1, build: 1, capture: 0 }, most: 4, ...over }) as ComputersReply["computers"][number];
  const see = async (over?: object) => { reply.computers.push(workshop(over)); await open(); await press(row("n1")); };
  const kind = (id: string) => screen()!.querySelector<HTMLElement>(`[data-kind="${id}"]`)!;
  const step = (id: string, name: string) => kind(id).querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!;
  const box = (id: string) => kind(id).querySelector<HTMLInputElement>("input, [role=checkbox]")!;

  it("changes how many of each kind it runs at once, up to what it can run", async () => {
    await see();
    expect(title()).toBe("workshop");
    expect(text()).toContain("12 threads · 32 GB memory");
    expect(text()).not.toContain("What’s wrong"); expect(button("Check again")).toBeUndefined();
    expect(kind("suite").querySelector("output")!.textContent).toBe("1");
    expect(step("suite", "One fewer").disabled).toBe(true);
    expect(step("capture", "One more")).toBeNull();
    reply.computers.at(-1)!.kinds = { suite: 2, build: 1, capture: 0 };
    await press(step("suite", "One more"));
    expect(told).toEqual([{ to: "/api/computers/settings", body: { id: "n1", kinds: { suite: 2, build: 1, capture: 0 } } }]);
    reply.computers.at(-1)!.kinds = { suite: 2, build: 1, capture: 1 };
    await press(box("capture"));
    expect(told[1]!.body.kinds).toEqual({ suite: 2, build: 1, capture: 1 });
    expect(kind("capture").querySelector("output")!.textContent).toBe("1");
    expect(text()).toContain("That’s the most it runs at once, all kinds together: 4.");
    expect(step("suite", "One more").disabled).toBe(true);
  });

  it("goes back to what the board has when a change can't be saved, and says why", async () => {
    await see();
    refuses = "It can run 4 jobs at once, all kinds together";
    await press(step("suite", "One more"));
    await vi.waitFor(async () => { await settle(); expect(screen()!.querySelector(".job-kinds ~ [role=status]")).toBeTruthy(); expect(kind("suite").querySelector("output")!.textContent).toBe("1"); });
    expect(screen()!.querySelector(".job-kinds ~ [role=status]")!.textContent).toContain(refuses);
  });

  it("says why a kind gets no jobs, and tries it again", async () => {
    await see({ trial: { threads: 12, memory: 32, kinds: { ...OK, capture: { ok: false, why: "Chrome doesn’t draw with a graphics card there" } } }, kinds: { suite: 1, build: 1, capture: 1 } });
    expect(kind("capture").textContent).toContain("Chrome doesn’t draw with a graphics card there");
    expect(kind("capture").querySelector("output")).toBeNull();
    await press(button("Check again"));
    expect(told).toEqual([{ to: "/api/computers/check", body: { id: "n1" } }]);
  });

  it("shows a check only when it failed", async () => {
    await see({ state: "failed", why: "its firewall rules are gone, so a job could reach your other devices" });
    expect(text()).toContain("What’s wrong: its firewall rules are gone, so a job could reach your other devices.");
    await press(button("Check again"));
    expect(told[0]!.to).toBe("/api/computers/check");
  });

  it("offers a first trial to one that never had it, and nothing to today's PC", async () => {
    await see({ state: "unchecked", trial: undefined, kinds: undefined, most: undefined });
    expect(text()).not.toContain("how many at once");
    await press(button("Try it out"));
    expect(told[0]!.to).toBe("/api/computers/check");
  });
});
