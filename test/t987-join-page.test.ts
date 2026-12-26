// @vitest-environment jsdom
// T987, the board page's half (the server's is test/t987-join-approve.test.ts): a computer that asks to join, from
// Settings: its code typed, its projects picked, the key asked for, and how each request ends.
import { createElement as h, act } from "../board/node_modules/react";
import { createRoot } from "../board/node_modules/react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AskEnd, Asking, AskingReply, Computer } from "../core/types";

const HOST = "studio.example-tail.ts.net", KEY = "SHA256:Jm0Example";
const bytes = (s: string) => new TextEncoder().encode(s).buffer;
let asking: AskingReply, computers: Computer[], posts: { to: string; body: any }[], answers: [number, object][], touch: () => Promise<unknown>;
let root: ReturnType<typeof createRoot>, el: HTMLElement;

const screen = () => document.querySelector<HTMLElement>(".settings")!;
const text = () => screen().textContent ?? "";
const title = () => document.getElementById("settings-title")!.textContent;
const button = (name: string) => [...screen().querySelectorAll("button")].find(b => b.textContent === name)!;
const field = () => screen().querySelector<HTMLInputElement>(".join input:not([type=checkbox])")!;
const ticks = () => Object.fromEntries([...screen().querySelectorAll<HTMLElement>(".join-pick li")].map(l => [l.textContent, l.querySelector("input")!.checked]));
const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(20); });
const poll = () => act(async () => { await vi.advanceTimersByTimeAsync(3100); });
const press = async (b: HTMLElement) => { await act(async () => b.click()); await settle(); };
const tick = (p: string) => press([...screen().querySelectorAll<HTMLElement>(".join-pick li")].find(l => l.textContent === p)!.querySelector("input")!);
const type = async (s: string) => { await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field(), s); field().dispatchEvent(new Event("input", { bubbles: true })); }); };
const asks = (over: Partial<Asking> = {}): Asking => ({ id: "r1", name: "workshop", address: "100.64.0.9", system: "Linux", account: "sam@example.test", key: KEY, at: Date.now() - 60_000, ends: Date.now() + 9 * 60_000, left: 5, had: [], ...over });
const over = (reason: AskEnd, had: string[] = []) => { asking = { ...asking, asking: [], ended: [{ id: "r1", name: "workshop", address: "100.64.0.9", reason, at: Date.now(), had }] }; };
const sign = (projects = ["shop"]) => ({ ok: false, sign: { payload: JSON.stringify({ kind: "computer", items: [{ name: "workshop", address: "100.64.0.9", key: KEY, code: "K7Q4MX", projects: projects.map(name => ({ name })) }] }), challenge: "AAAA", rpId: HOST, allow: ["BBBB"], trial: false } });
async function open(project = "shop") {
  const m = await import("../board/src/settings/Settings");
  root = createRoot(el);
  await act(async () => root.render(h("div", null, h(m.SettingsButton), h(m.Settings, { project }))));
  await press(el.querySelector("button")!);
}
const openRequest = async (project?: string) => { await open(project); await press(screen().querySelector<HTMLElement>("[data-asking]")!); };

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  asking = { ok: true, projects: ["shop", "app"], asking: [asks()], ended: [] };
  computers = []; posts = []; answers = [];
  touch = async () => ({ rawId: bytes("id"), response: { authenticatorData: bytes("a"), clientDataJSON: bytes("c"), signature: bytes("s") } });
  el = document.body.appendChild(document.createElement("div"));
  el.id = "root";
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
  vi.stubGlobal("PublicKeyCredential", class {});
  Object.defineProperty(navigator, "credentials", { configurable: true, value: { get: () => touch() } });
  vi.stubGlobal("fetch", async (at: string, init?: RequestInit) => {
    if (init?.method === "POST") { posts.push({ to: at, body: JSON.parse(String(init.body)) }); const [status, r] = answers.shift()!; return Response.json(r, { status }); }
    if (at === "/api/devices") return Response.json({ ok: true, host: HOST, devices: [{ id: "d1", name: "iPhone", added: "2026-12-12T12:00:00Z", seen: "2026-12-12T12:00:00Z" }] });
    if (at === "/api/computers/asking") return Response.json(asking);
    if (at === "/api/computers") return Response.json({ ok: true, computer: "studio", host: HOST, checks: ["tailscale", "phone", "passkey"].map(id => ({ id, ok: true })), computers });
    if (at.startsWith("/api/computers?line=")) return Response.json({ ok: true, line: "curl x" });
    throw new Error("unexpected " + at);
  });
});
afterEach(async () => { await act(async () => root.unmount()); el.remove(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("a computer that asks to join", () => {
  it("takes the place of the steps once it asks", async () => {
    const one = asking.asking; asking = { ...asking, asking: [] };
    await open();
    expect(screen().querySelector("[data-asking]")).toBeNull();
    await press(button("Add a computer"));
    expect(title()).toBe("Add a computer");
    expect(text()).toContain("Waiting for a computer to ask");
    asking = { ...asking, asking: one };
    await poll();
    expect(title()).toBe("workshop asks to join");
  });

  it("leaves the pick to the designer when more than one asks", async () => {
    asking = { ...asking, asking: [asks(), asks({ id: "r2", name: "attic" })] };
    await open();
    await press(button("Add a computer"));
    expect(title()).toBe("Add a computer");
    await press(screen().querySelector<HTMLElement>('[data-asking="r2"]')!);
    expect(title()).toBe("attic asks to join");
  });

  it("says who asks, and has the project the designer started from ticked", async () => {
    await openRequest();
    for (const t of ["Only go on if you just pasted the line there.", "Linux, on Tailscale as sam@example.test", "Asked a minute ago", "The request ends in 9 minutes", "Your phone or a USB key."]) expect(text()).toContain(t);
    expect(ticks()).toEqual({ shop: true, app: false });
    expect(text()).not.toContain("with another SSH key");
  });

  it("keeps the ones it was approved for ticked", async () => {
    asking = { ...asking, asking: [asks({ had: ["app", "gone"] })] };
    await openRequest("");
    expect(ticks()).toEqual({ shop: false, app: true });
  });

  it("says when its key is another one, and ticks only where the designer started from", async () => {
    asking = { ...asking, asking: [asks({ had: ["app"], changed: true })] };
    await openRequest("shop");
    expect(ticks()).toEqual({ shop: true, app: false });
    expect(text()).toContain("approved before, with another SSH key");
  });

  it.each(["Escape", "Close"])("approves nothing by a touch that comes after %s", async (how) => {
    let touched!: () => void;
    const given = touch; touch = async () => { await new Promise<void>(ok => { touched = ok; }); return given(); };
    answers = [[428, sign()], [200, { ok: true }]];
    await openRequest();
    await type("K7Q-4MX"); await press(button("Approve with your key"));
    expect(title()).toBe("Touch your key");
    if (how === "Close") await press(button("Close"));
    else await act(async () => { screen().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    await act(async () => touched()); await settle();
    expect(posts).toHaveLength(1);
  });

  it("asks for no key once the designer left", async () => {
    const get = vi.fn(touch); touch = get;
    let reply!: (r: Response) => void;
    const real = fetch; vi.stubGlobal("fetch", (at: string, init?: RequestInit) => (init?.method === "POST" ? new Promise<Response>(ok => { reply = ok; }) : real(at, init)));
    await openRequest();
    await type("K7Q-4MX"); await press(button("Approve with your key"));
    await act(async () => { screen().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    await act(async () => reply(Response.json(sign(), { status: 428 }))); await settle();
    expect(get).not.toHaveBeenCalled();
  });

  it("needs a whole code and a project", async () => {
    await openRequest();
    const off = () => button("Approve with your key").hasAttribute("disabled");
    expect(off()).toBe(true);
    await type("k7q-4m"); expect(off()).toBe(true);
    await type("k7q-4mx"); expect(off()).toBe(false); expect(field().value).toBe("K7Q-4MX");
    await tick("shop"); expect(off()).toBe(true); expect(text()).toContain("Pick at least one project.");
    await tick("app"); expect(off()).toBe(false);
  });

  it("approves with the key, showing what the server has it sign", async () => {
    let touched!: () => void;
    const given = touch; touch = async () => { await new Promise<void>(ok => { touched = ok; }); return given(); };
    answers = [[428, sign(["shop", "app"])], [200, { ok: true }]];
    await openRequest();
    await tick("app"); await type("K7Q-4MX");
    await press(button("Approve with your key"));
    expect(title()).toBe("Touch your key");
    for (const t of ["Your touch approves exactly this.", "100.64.0.9 on Tailscale", "K7Q-4MX", "shop, app", KEY]) expect(text()).toContain(t);
    expect(posts).toEqual([{ to: "/api/computers/approve", body: { id: "r1", code: "K7Q-4MX", projects: ["shop", "app"] } }]);
    computers = [{ id: "n1", name: "workshop", state: "trying", jobs: [], projects: ["shop", "app"] }];
    await act(async () => touched()); await settle();
    expect(posts[1]!.body).toMatchObject({ id: "r1", code: "K7Q-4MX", projects: ["shop", "app"], signed: { payload: sign(["shop", "app"]).sign.payload } });
    expect(title()).toBe("workshop is approved");
    expect(text()).toContain("shop, app"); expect(text()).toContain("It’s being tried out now");
    await press(button("Back to Settings"));
    // the board's list still has it until it's asked again
    expect(asking.asking).toHaveLength(1);
    expect(screen().querySelector("[data-asking]")).toBeNull();
    await poll();
    expect(screen().querySelector("[data-asking]")).toBeNull();
    expect(screen().querySelector('[data-computer="n1"] .state')!.textContent).toBe("Trying it out");
  });

  it("approves nothing without the touch, and never sends it unsigned", async () => {
    touch = async () => { throw new Error("cancelled"); };
    answers = [[428, sign()], [428, sign()]];
    await openRequest();
    await type("K7Q-4MX");
    for (let n = 1; n <= 2; n++) {
      await press(button("Approve with your key"));
      expect(title()).toBe("workshop asks to join");
      expect(text()).toContain("Your key wasn’t touched, so nothing was approved");
      expect(text()).not.toContain("without a touch");
      expect(field().value).toBe("K7Q-4MX");
      expect(posts).toHaveLength(n);
    }
    expect(posts.every(p => !("signed" in p.body) && !("unsigned" in p.body))).toBe(true);
  });

  it("counts wrong codes down, and is gone after the last", async () => {
    answers = [[403, { ok: false, left: 4, error: "x" }], [403, { ok: false, left: 1, error: "x" }], [410, { ok: false, gone: "tries", error: "x" }]];
    await openRequest();
    await type("AAA-AAA"); await press(button("Approve with your key"));
    expect(text()).toContain("That isn’t the code on workshop. 4 tries left.");
    expect(document.activeElement).toBe(field());
    await press(button("Approve with your key"));
    expect(text()).toContain("1 try left.");
    await press(button("Approve with your key"));
    expect(title()).toBe("The request is gone");
    expect(text()).toContain("wrong five times");
  });

  it("says where to approve when the key isn't for this address", async () => {
    answers = [[403, { ok: false, elsewhere: true, error: `Your key doesn’t sign at this address. Approve at https://${HOST}` }]];
    await openRequest();
    await type("K7Q-4MX"); await press(button("Approve with your key"));
    expect(text()).toContain(`Approve at https://${HOST}`);
    expect(text()).toContain("its passkey won’t sign at localhost");
  });

  it("ends one that isn't theirs", async () => {
    answers = [[200, { ok: true }]];
    await openRequest();
    await press(button("Not mine"));
    expect(posts).toEqual([{ to: "/api/computers/refuse", body: { id: "r1" } }]);
    expect(title()).toBe("The request is gone");
    for (const t of ["it got no access and none of your code", "can’t ask again for a day", "Tailscale calls it workshop, 100.64.0.9", "Machines page"]) expect(text()).toContain(t);
    expect(document.activeElement).toBe(screen());
  });

  it("shows how it really ended when Not mine comes after another phone's approval", async () => {
    answers = [[410, { ok: false, gone: "approved", error: "x" }]];
    await openRequest();
    await press(button("Not mine"));
    expect(title()).toBe("workshop is approved");
    expect(text()).not.toContain("got no access"); expect(text()).not.toContain("for a day");
  });

  it("promises no day out when the board couldn't save it, and keeps the error", async () => {
    answers = [[500, { ok: false, gone: "unsaved", error: "The board couldn’t save that: its log says why" }]];
    await openRequest();
    await press(button("Not mine"));
    over("unsaved");
    for (let n = 0; n < 2; n++) {
      expect(title()).toBe("The request is gone");
      expect(text()).toContain("its log says why"); expect(text()).toContain("that computer can ask again");
      expect(text()).not.toContain("for a day");
      await poll();
    }
  });

  it("says what an earlier approval still allows", async () => {
    asking = { ...asking, asking: [asks({ had: ["app"] })] };
    answers = [[200, { ok: true }]];
    await openRequest();
    await press(button("Not mine"));
    for (let n = 0; n < 2; n++) {
      expect(text()).toContain("This request wasn’t approved, but workshop is still approved for app.");
      expect(text()).toContain("can’t ask again for a day");
      expect(text()).not.toContain("got no access");
      over("refused", ["app"]); await poll();
    }
  });

  it.each([["timeout", "within ten minutes"], ["left", "stopped waiting"], ["approved", ""]] as const)("follows a request that ends elsewhere (%s)", async (reason, says) => {
    await openRequest();
    over(reason, reason === "approved" ? ["app"] : []);
    await poll();
    if (reason === "approved") expect(text()).toContain("Approved forapp"); // what another phone picked
    expect(title()).toBe(reason === "approved" ? "workshop is approved" : "The request is gone");
    expect(text()).toContain(says);
    asking = { ...asking, ended: [] }; // the board forgets it after ten minutes, and this page stays as it was
    await poll();
    expect(title()).toBe(reason === "approved" ? "workshop is approved" : "The request is gone");
    expect(text()).toContain(says);
    expect(text()).not.toContain("The board restarted");
  });

  it("says so when the board restarted, and leads to the computer's next request", async () => {
    await openRequest();
    asking = { ...asking, asking: [asks({ had: ["app"] })] };
    await poll();
    answers = [[500, { ok: false, error: "an error from before" }]];
    await press(button("Not mine"));
    expect(text()).toContain("an error from before");
    asking = { ...asking, asking: [asks({ id: "r9" })], ended: [] };
    await poll();
    expect(text()).not.toContain("an error from before");
    expect(text()).toContain("The board restarted");
    for (const t of ["got no access", "wasn’t approved"]) expect(text()).not.toContain(t); // it may have been, by another phone
    await press(button("See the new request"));
    expect(title()).toBe("workshop asks to join");
  });
});
