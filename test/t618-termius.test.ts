// @vitest-environment jsdom
// T618: the PM in Termius from the phone. The PM's screen (GET /api/screen?member=PM) carries the tmux attach command
// for its session (from pm.json) and whether the laptop takes SSH (core/board/screen.mjs readSsh, cached by sshCache);
// the phone's Watch on the PM shows Open in Termius (ssh://user@host), the command with Copy and the warning while SSH
// is on, one line on turning it on while it's off, and neither while the PM's tmux session isn't running. The laptop's
// Watch is unchanged. tmux is real (a server of the test's own); tailscale is a stand-in script.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { act, createElement } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { attachOf, readSsh, sshCache } from "../core/board/screen.mjs";
import { proc } from "../core/proc.mjs";

const phone = vi.hoisted(() => ({ on: true }));
vi.mock("../board/src/api", async (orig) => ({ ...(await orig<typeof import("../board/src/api")>()), onLaptop: () => !phone.on }));
const { WatchPanel, sshHref } = await import("../board/src/ly1/WatchPanel");

const ROOT = path.resolve(__dirname, "..");
const put = (f: string, v: unknown, mode?: number) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v)); if (mode) fs.chmodSync(f, mode); };
const ME = os.userInfo().username;

describe("the attach command (attachOf)", () => {
  it("names the PM's own tmux server and session, quoted only when it must be", () => {
    expect(attachOf({ server: "ringmaster-pm-proj", session: "pm-proj" })).toBe("tmux -L ringmaster-pm-proj attach -t pm-proj");
    expect(attachOf({ server: "a b", session: "it's" })).toBe("tmux -L 'a b' attach -t 'it'\\''s'");
  });
});

describe("whether the laptop takes SSH (readSsh)", () => {
  const ts = (prefs: unknown, status: unknown = { Self: { DNSName: "laptop.tail-x.ts.net." } }) => async (_cmd: string, args: string[]) => {
    const v = args[0] === "debug" ? prefs : status;
    if (v instanceof Error) throw v;
    return typeof v === "string" ? v : JSON.stringify(v);
  };
  const CLOSED = 1; // nothing listens on port 1

  it("on through Tailscale SSH when debug prefs says RunSSH; the user from the OS, the tailnet name without its dot", async () => {
    expect(await readSsh({ run: ts({ RunSSH: true }), port: CLOSED })).toEqual({ on: true, via: "tailscale", user: ME, host: "laptop.tail-x.ts.net" });
  });

  it("on through sshd when something listens on the port", async () => {
    const srv = net.createServer(s => s.destroy());
    await new Promise<void>(r => srv.listen(0, "127.0.0.1", r));
    try {
      expect(await readSsh({ run: ts({ RunSSH: false }), port: (srv.address() as net.AddressInfo).port })).toMatchObject({ on: true, via: "sshd" });
    } finally { srv.close(); }
  });

  it("off when neither; a failing or unreadable tailscale reads as off, and the hostname stands in for the tailnet name", async () => {
    expect(await readSsh({ run: ts({ RunSSH: false }), port: CLOSED })).toMatchObject({ on: false, via: null });
    expect(await readSsh({ run: ts(new Error("tailscale: not running"), new Error("no")), port: CLOSED })).toEqual({ on: false, via: null, user: ME, host: os.hostname() });
    expect(await readSsh({ run: ts("not json {", "{}"), port: CLOSED })).toEqual({ on: false, via: null, user: ME, host: os.hostname() });
    expect(await readSsh({ run: ts({ RunSSH: "yes" }), port: CLOSED })).toMatchObject({ on: false });
  });
});

describe("the cache (sshCache)", () => {
  it("answers at once, never waiting on a read; at most one read per 30 s", async () => {
    let t = 0, reads = 0, land: (v: unknown) => void = () => {};
    const get = sshCache({ now: () => t, read: () => { reads++; return new Promise(r => { land = r; }); } });
    expect(get()).toBeNull(); // the read runs, unanswered: no wait
    expect(get()).toBeNull();
    expect(reads).toBe(1);
    land({ on: true }); await Promise.resolve(); await Promise.resolve();
    expect(get()).toEqual({ on: true });
    t = 29_999; get();
    expect(reads).toBe(1);
    t = 30_000; expect(get()).toEqual({ on: true }); // the old answer while the new read runs
    expect(reads).toBe(2);
    t = 70_000; get(); // still running: no second read beside it
    expect(reads).toBe(2);
  });

  it("a read that throws reads as off", async () => {
    const get = sshCache({ read: () => Promise.reject(new Error("boom")) });
    get(); await new Promise(r => setTimeout(r, 0));
    expect(get()).toMatchObject({ on: false, via: null });
  });
});

describe("GET /api/screen for the PM (the server's response)", () => {
  let dir: string, child: ChildProcess | null = null, port: number, server: string;
  const tmux = (...a: string[]) => spawnSync("tmux", ["-L", server, ...a], { encoding: "utf8" });
  function serve(runSsh: boolean) {
    put(dir + "/tailscale", `#!/bin/sh\nif [ "$1" = debug ]; then echo '{"RunSSH": ${runSsh}}'; else echo '{"Self":{"DNSName":"laptop.tail-x.ts.net."}}'; fi\n`, 0o755);
    const e: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("TMUX")) e[k] = v;
    return new Promise<void>((resolve, reject) => {
      child = spawn("node", [ROOT + "/core/board/server.mjs"], {
        env: { ...e, RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_HARNESS: dir + "/h", RINGMASTER_STATE: dir + "/state", RINGMASTER_STATE_ROOT: dir + "/state", RINGMASTER_BOARD_PORT: "0", RINGMASTER_BOARD_DIST: dir + "/dist", RINGMASTER_NOTIFY: "off", RINGMASTER_BOARD_TAILSCALE: dir + "/tailscale", RINGMASTER_BOARD_SSH_PORT: "1" },
        stdio: ["ignore", "pipe", "pipe"],
      });
      let out = "";
      child.stdout!.on("data", d => { out += d; const m = /localhost:(\d+)/.exec(out); if (m) { port = Number(m[1]); resolve(); } });
      child.on("exit", code => reject(new Error("board exited " + code + ": " + out)));
    });
  }
  const get = (member: string) => new Promise<{ status: number; json: any }>((resolve, reject) => {
    http.get({ host: "127.0.0.1", port, path: `/api/screen?project=proj&member=${member}`, headers: { host: `localhost:${port}` } }, res => {
      let t = ""; res.on("data", d => t += d); res.on("end", () => resolve({ status: res.statusCode!, json: JSON.parse(t) }));
    }).on("error", reject);
  });
  /** The PM's screen once the cached SSH read has landed (the first answer has none: it never waits for it). */
  const settled = async () => {
    let r = await get("PM");
    for (let i = 0; i < 60 && r.status === 200 && !r.json.ssh; i++) { await new Promise(x => setTimeout(x, 50)); r = await get("PM"); }
    return r;
  };

  beforeEach(() => {
    dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "t618-")));
    server = "ringmaster-t618" + path.basename(dir).slice(-6).toLowerCase().replace(/[^a-z0-9]/g, "x");
    const repo = dir + "/proj";
    put(repo + "/.ringmaster/config.json", { name: "proj" });
    put(repo + "/.ringmaster/team-status.json", { updated: "x", people: [], done: [] });
    put(dir + "/machine.json", { designer: "Sam", projects: [repo] });
    put(dir + "/state/proj/sessions.json", { members: [{ name: "eng1", unit: "u1", tree: "t1", started: 1, tmux: { server, session: "proj-eng1" } }] });
    put(dir + "/state/proj/pm.json", { pid: process.pid, start: proc.start(process.pid), path: "/x", at: "x", tmux: { server, session: "pm-proj" } });
  });
  afterEach(() => {
    child?.kill(); child = null;
    tmux("kill-server");
    fs.rmSync(`/tmp/tmux-${process.getuid!()}/${server}`, { force: true });
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 1000 });
  });

  it("(1) SSH on: the attach command from pm.json and ssh on, with the user and the tailnet name", async () => {
    await serve(true);
    expect(tmux("new-session", "-d", "-s", "pm-proj", "--", "sleep", "60").status).toBe(0);
    const r = await settled();
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ ok: true, attach: `tmux -L ${server} attach -t pm-proj`, ssh: { on: true, via: "tailscale", user: ME, host: "laptop.tail-x.ts.net" } });
  });

  it("(2) SSH off: ssh off, the attach command still there", async () => {
    await serve(false);
    tmux("new-session", "-d", "-s", "pm-proj", "--", "sleep", "60");
    const r = await settled();
    expect(r.json).toMatchObject({ ok: true, attach: `tmux -L ${server} attach -t pm-proj`, ssh: { on: false, via: null } });
  });

  it("(3) no tmux session: a 404 with neither; a member's screen never carries them", async () => {
    await serve(true);
    expect(await get("PM")).toEqual({ status: 404, json: { ok: false, error: "PM's tmux session isn't running" } });
    tmux("new-session", "-d", "-s", "proj-eng1", "--", "sleep", "60");
    const r = await get("eng1");
    expect(r.status).toBe(200);
    expect(r.json).not.toHaveProperty("attach");
    expect(r.json).not.toHaveProperty("ssh");
  });
});

describe("the PM's Watch on the phone (the panel's render)", () => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  let host: HTMLDivElement, root: Root, reply: unknown;
  const ATTACH = "tmux -L ringmaster-pm-proj attach -t pm-proj";
  const on = { on: true, via: "tailscale", user: "sam", host: "laptop.tail-x.ts.net" };
  const screen = (ssh: unknown) => ({ ok: true, text: "pm here", cols: 80, at: new Date().toISOString(), attach: ATTACH, ssh });
  const draw = (member: string) => act(async () => { root.render(createElement(WatchPanel, { member, onClose: () => {} })); });
  const q = (sel: string) => document.querySelector<HTMLElement>(sel);

  beforeEach(() => {
    phone.on = true;
    window.matchMedia = ((m: string) => ({ matches: false, media: m, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {} })) as never;
    (Element.prototype as unknown as { getAnimations: () => [] }).getAnimations = () => [];
    globalThis.fetch = vi.fn(async () => ({ json: async () => reply }) as Response) as never;
    host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  });
  afterEach(async () => { await act(async () => root.unmount()); host.remove(); });
  const settle = () => act(async () => { await new Promise(r => setTimeout(r, 0)); });

  it("(1) SSH on: Open in Termius (ssh://user@host), the attach command, Copy (to the clipboard) and the warning", async () => {
    reply = screen(on);
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    await draw("PM"); await settle();
    const user = "sam", host = ["laptop", "tail-x", "ts", "net"].join(".");
    expect(sshHref(on)).toBe("ssh://" + user + "@" + host);
    const open = q("[data-termius-open]")!;
    expect(open.textContent).toBe("Open in Termius");
    expect(open.closest("a")?.getAttribute("href") ?? open.getAttribute("href")).toBe("ssh://" + user + "@" + host);
    expect(q("[data-termius-attach]")!.textContent).toBe(ATTACH);
    await act(async () => { q("[data-termius-copy]")!.click(); });
    expect(writeText).toHaveBeenCalledWith(ATTACH);
    expect(q("[data-termius-copy]")!.textContent).toBe("Copied");
    expect(q("[data-termius-warning]")!.textContent).toMatch(/If the laptop’s PM window is closed, closing Termius ends the PM/);
    expect(q("[data-termius=off]")).toBeNull();
  });

  it("(2) SSH off: one line on how to turn it on, no button", async () => {
    reply = screen({ ...on, on: false, via: null });
    await draw("PM"); await settle();
    expect(q("[data-termius=off]")!.textContent).toBe("To open the PM in Termius, turn SSH on on the laptop: sudo tailscale set --ssh, or start sshd.");
    expect(q("[data-termius-open]")).toBeNull();
    expect(q("[data-termius-attach]")).toBeNull();
  });

  it("(3) no tmux session: neither row", async () => {
    reply = { ok: false, error: "PM's tmux session isn't running" };
    await draw("PM"); await settle();
    expect(q("[data-termius]")).toBeNull();
  });

  it("neither until the server's SSH read has landed, nor on a member's Watch, nor on the laptop", async () => {
    reply = screen(null);
    await draw("PM"); await settle();
    expect(q("[data-termius]")).toBeNull();
    await act(async () => root.render(createElement("div")));
    reply = screen(on);
    await draw("eng1"); await settle();
    expect(q("[data-termius]")).toBeNull();
    await act(async () => root.render(createElement("div")));
    phone.on = false;
    await draw("PM"); await settle();
    expect(q("[data-termius]")).toBeNull();
    expect(q("[data-open-terminal]")).not.toBeNull();
  });
});
