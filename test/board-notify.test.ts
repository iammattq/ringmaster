// The Notifications row (T59): on the laptop itself, with notify-send on, a plain line and no switch (nothing shows
// twice); without notify-send, or in any other browser, the switch; an iPhone tab says to add the board to the Home
// Screen first.
import { describe, expect, it } from "vitest";
import { awaitingServer, isLocal, keyBytes, needsInstall, rowFor, watchPermission } from "../board/src/notifyRow";

describe("the Notifications row", () => {
  it("on a localhost page with the desktop's notifications, the switch turns those on and off, whatever this browser says (T108)", () => {
    expect(rowFor({ local: true, desktop: true, desktopOn: true, support: "ok", on: false })).toEqual({ kind: "switch", on: true });
    expect(rowFor({ local: true, desktop: true, desktopOn: false, support: "ok", on: true })).toEqual({ kind: "switch", on: false });
    // the browser's own permission or support doesn't matter: the board server shows them, not the browser
    expect(rowFor({ local: true, desktop: true, desktopOn: true, support: "denied", on: false })).toEqual({ kind: "switch", on: true });
    expect(rowFor({ local: true, desktop: true, desktopOn: false, support: "unsupported", on: false })).toEqual({ kind: "switch", on: false });
  });
  it("on a localhost page the switch waits for the server's answer (laptop or Web Push), elsewhere it doesn't (T108)", () => {
    expect(awaitingServer(true, null)).toBe(true);
    expect(awaitingServer(true, undefined)).toBe(true);
    expect(awaitingServer(true, { on: true, key: "k", desktop: true, desktopOn: false })).toBe(false);
    expect(awaitingServer(false, null)).toBe(false);
  });
  it("on a localhost page without notify-send, keeps the switch so the laptop still gets them", () => {
    expect(rowFor({ local: true, desktop: false, support: "ok", on: false })).toEqual({ kind: "switch", on: false });
  });
  it("over the tailnet, the switch, on or off as this browser is subscribed", () => {
    expect(rowFor({ local: false, desktop: true, support: "ok", on: true })).toEqual({ kind: "switch", on: true });
  });
  it("an iPhone's browser tab: add the board to the Home Screen first", () => {
    expect(rowFor({ local: false, desktop: true, support: "install", on: false })).toEqual({ kind: "line", text: "Add the board to your Home Screen to get notifications", on: false });
    const iphone = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
    expect(needsInstall(iphone, 5, false)).toBe(true);
    expect(needsInstall(iphone, 5, true)).toBe(false);
    expect(needsInstall("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15", 5, false)).toBe(true); // an iPad
    expect(needsInstall("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15", 0, false)).toBe(false);
    expect(needsInstall("Mozilla/5.0 (Linux; Android 15) Chrome/140 Mobile", 5, false)).toBe(false);
  });
  it("says why when it can't: blocked, unsupported, the server can't send", () => {
    expect(rowFor({ local: false, desktop: false, support: "denied", on: false }).kind).toBe("line");
    // blocked: off whatever the subscription says, so the bell never says on when nothing can arrive
    expect(rowFor({ local: false, desktop: false, support: "denied", on: true })).toEqual({ kind: "line", text: "Blocked in this browser’s settings for the board", on: false });
    expect(rowFor({ local: false, desktop: false, support: "unsupported", on: false })).toMatchObject({ text: "This browser can’t show notifications" });
    expect(rowFor({ local: false, desktop: false, support: "server-off", on: false }).kind).toBe("line");
  });
  it("knows the laptop's own addresses, and decodes the server's key", () => {
    expect(isLocal("localhost:4777")).toBe(true);
    expect(isLocal("127.0.0.1:4777")).toBe(true);
    expect(isLocal("laptop.tail1.ts.net")).toBe(false);
    expect([...keyBytes("AQID_w")]).toEqual([1, 2, 3, 255]);
  });
});

describe("following the permission", () => {
  const fakeStatus = (state: string) => {
    const fs: (() => void)[] = [];
    return { state, fs, addEventListener: (_: "change", f: () => void) => fs.push(f), removeEventListener: (_: "change", f: () => void) => fs.splice(fs.indexOf(f), 1), change(to: string) { this.state = to; for (const f of [...fs]) f(); } };
  };
  it("tells the permission at once and on each change, until stopped; the browser's prompt is default", async () => {
    const st = fakeStatus("granted"), seen: string[] = [];
    const asked: string[] = [];
    const stop = watchPermission({ query: async (d) => { asked.push(d.name); return st; } }, p => seen.push(p));
    await Promise.resolve(); await Promise.resolve();
    expect(asked).toEqual(["notifications"]);
    st.change("denied");
    st.change("prompt");
    expect(seen).toEqual(["granted", "denied", "default"]);
    stop();
    st.change("granted");
    expect(seen).toHaveLength(3);
    expect(st.fs).toHaveLength(0);
  });
  it("falls back to onchange where there's no addEventListener", async () => {
    const st: { state: string; onchange?: (() => void) | null } = { state: "default" }, seen: string[] = [];
    const stop = watchPermission({ query: async () => st }, p => seen.push(p));
    await Promise.resolve(); await Promise.resolve();
    st.state = "denied"; st.onchange?.();
    expect(seen).toEqual(["default", "denied"]);
    stop();
    expect(st.onchange).toBeNull();
  });
  it("does nothing where the Permissions API can't: none, or a query that refuses the name", async () => {
    const seen: string[] = [];
    expect(() => watchPermission(undefined, p => seen.push(p))()).not.toThrow();
    expect(() => watchPermission({}, p => seen.push(p))()).not.toThrow();
    watchPermission({ query: () => Promise.reject(new TypeError("not a valid permission name")) }, p => seen.push(p));
    await new Promise(r => setTimeout(r, 0));
    expect(seen).toEqual([]);
  });
});
