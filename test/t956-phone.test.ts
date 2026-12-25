// T956: `ringmaster phone`, run whole against a stand-in Tailscale CLI, systemctl and board: what it changes, what it
// leaves, each failure's fix, and the QR code it prints.
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { encode } from "uqr";
import { redeem } from "../core/board/devices.mjs";
import { qrLines } from "../core/phone.mjs";
import { writeJson } from "../core/queue-lib.mjs";
import { fixInPlace, gatePipedToTail } from "../core/tool-guard.mjs";

const HOST = "laptop.example-tail.ts.net";
const BIN = path.resolve(import.meta.dirname, "../bin/ringmaster");
const open: http.Server[] = [];
afterEach(() => { for (const s of open.splice(0)) s.close(); });

type Setup = {
  state?: object | null; serves?: object; remoteHost?: string; onServe?: string; cli?: "configured" | "on PATH" | "missing";
  takes?: string[]; restarts?: boolean; board?: boolean; other?: boolean; busy?: boolean; approves?: boolean; config?: string;
};
const web = (proxy: string, port = 443) => ({ TCP: { [port]: { HTTPS: true } }, Web: { [`${HOST}:${port}`]: { Handlers: { "/": { Proxy: proxy } } } } });
const running = { BackendState: "Running", Self: { DNSName: `${HOST}.` } };

/** One machine: `state` is what `tailscale status` says (null: no daemon), `serves` its serve config (PORT stands for the
 *  board's port), `onServe` a shell line run in place of a working `serve --bg`, `takes` the names the board answers to,
 *  `approves` a board that lets approved phones alone in at it (T957), `busy` one that fails its first answer to the tailnet name, `restarts` whether systemctl's restart teaches it the config's remoteHost. */
async function machine({ state = running, serves = {}, remoteHost, onServe, cli = "configured", takes = [HOST], restarts = true, board = true, other = false, busy = false, approves = false, config }: Setup = {}) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "t956-"));
  const file = (n: string) => path.join(d, n);
  const server = http.createServer((req, res) => {
    if (other) { res.end("<h1>Some other app</h1>"); return; }
    if (busy && req.headers.host === HOST) { busy = false; res.writeHead(503); res.end(); return; }
    if (approves && req.headers.host === HOST) { res.writeHead(403); res.end(JSON.stringify({ ok: false, unpaired: true, error: "This phone isn't approved" })); return; }
    const names = [`localhost:${port}`, ...takes, ...(fs.existsSync(file("restarted")) && restarts ? [JSON.parse(fs.readFileSync(file("config.json"), "utf8")).remoteHost] : [])];
    res.writeHead(names.includes(req.headers.host ?? "") ? 200 : 421); res.end(JSON.stringify({ version: "abc", current: "abc", pages: [] }));
  });
  await new Promise<void>(r => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  if (board) open.push(server); else await new Promise(r => server.close(r));

  fs.writeFileSync(file("serve.json"), JSON.stringify(serves).replaceAll("PORT", String(port)));
  if (state) fs.writeFileSync(file("status.json"), JSON.stringify(state));
  fs.mkdirSync(file("bin"));
  const works = `echo '${JSON.stringify(web("http://127.0.0.1:PORT"))}' | sed "s/PORT/$3/" > ${d}/serve.json`;
  fs.writeFileSync(file("bin/tailscale"), `#!/bin/sh
echo "$*" >> ${d}/calls
if [ "$1" = --socket ]; then [ "$2" = ${d}/ts.sock ] || exit 1; shift 2; fi
case "$1 $2" in
  "status --json") cat ${d}/status.json 2>/dev/null || { echo "failed to connect to local tailscaled" >&2; exit 1; } ;;
  "serve status") cat ${d}/serve.json ;;
  "serve --bg") ${onServe ?? works} ;;
  *) exit 64 ;;
esac
`, { mode: 0o755 });
  fs.writeFileSync(file("systemctl"), `#!/bin/sh\necho "$*" >> ${d}/systemctl.calls\ntouch ${d}/restarted\n`, { mode: 0o755 });
  const written = config ?? JSON.stringify({ designer: "Sam", ...(remoteHost ? { remoteHost } : {}), ...(cli === "configured" ? { tailscale: { cli: file("bin/tailscale"), socket: file("ts.sock") } } : {}) });
  fs.writeFileSync(file("config.json"), written, { mode: 0o600 });

  // PATH without a real tailscale: node and the shell's own tools, linked in
  fs.mkdirSync(file("tools"));
  for (const t of ["bash", "sh", "cat", "sed", "touch", "dirname", "readlink"]) {
    const at = (process.env.PATH ?? "").split(":").map(p => path.join(p, t)).find(p => fs.existsSync(p));
    if (at) fs.symlinkSync(at, file(`tools/${t}`));
  }
  fs.symlinkSync(process.execPath, file("tools/node"));
  const run = () => new Promise<{ code: number | null; out: string; err: string }>((resolve) => {
    const p = spawn(BIN, ["phone"], { env: {
      HOME: d, PATH: [...(cli === "on PATH" ? [file("bin")] : []), file("tools")].join(":"), RINGMASTER_OS: "linux",
      RINGMASTER_CONFIG: file("config.json"), RINGMASTER_BOARD_PORT: String(port), PHONE_SYSTEMCTL: file("systemctl"),
    } });
    let out = "", err = "";
    p.stdout.on("data", x => (out += x)); p.stderr.on("data", x => (err += x));
    p.on("close", code => resolve({ code, out, err }));
  });
  const lines = (n: string) => { try { return fs.readFileSync(file(n), "utf8").trim().split("\n"); } catch { return []; } };
  return {
    d, port, run,
    served: () => lines("calls").filter(l => l.includes("serve --bg")),
    restarts: () => lines("systemctl.calls"),
    config: () => fs.readFileSync(file("config.json"), "utf8"), written,
    mode: () => fs.statSync(file("config.json")).mode & 0o777,
    json: () => JSON.parse(fs.readFileSync(file("config.json"), "utf8")),
  };
}
type Machine = Awaited<ReturnType<typeof machine>>;
/** Nothing on the machine was changed. */
const untouched = (m: Machine) => { expect(m.served()).toEqual([]); expect(m.restarts()).toEqual([]); expect(m.config()).toBe(m.written); };
/** The pairing code a run printed (T957), as its QR code carries it. */
const codeIn = (out: string) => /^code (\w{4})-(\w{4})$/m.exec(out)?.slice(1).join("") ?? "none printed";
const qr = (out: string) => qrLines(encode(`https://${HOST}/pair#${codeIn(out)}`, { border: 4 }).data, false).join("\n");

describe("a machine that's set up", () => {
  it("changes nothing, and prints the address and its QR code", async () => {
    const m = await machine({ serves: web("http://127.0.0.1:PORT"), remoteHost: HOST });
    const r = await m.run();
    expect(r.err).toBe("");
    expect(r.code).toBe(0);
    expect(r.out).toContain("Nothing needed changing.");
    expect(r.out).not.toContain("changed:");
    expect(r.out).toContain(`${qr(r.out)}\n\nhttps://${HOST}\ncode `);
    // the code it shows is the one the board takes (T957)
    expect(redeem(path.join(m.d, ".local/state/ringmaster/.devices"), codeIn(r.out), { name: "iPhone" })).not.toBeNull();
    untouched(m);
  });
  it("finds Tailscale on PATH when the config names none", async () => {
    const m = await machine({ serves: web("http://127.0.0.1:PORT"), remoteHost: HOST, cli: "on PATH" });
    expect((await m.run()).out).toContain("Nothing needed changing.");
  });
});

describe("Tailscale in userspace networking, which hands a device's traffic to localhost (T957)", () => {
  it.each([[false, true], [true, false]])("TUN %s: warned %s, and it goes on", async (TUN, warned) => {
    const m = await machine({ state: { ...running, TUN }, serves: web("http://127.0.0.1:PORT"), remoteHost: HOST });
    const r = await m.run();
    expect(r.code).toBe(0);
    expect(r.out.includes("userspace networking")).toBe(warned);
    expect(codeIn(r.out)).toHaveLength(8);
  });
});

describe("what isn't set up yet", () => {
  it("serves the board, sets remoteHost and restarts the board, naming each; a second run changes nothing", async () => {
    const m = await machine({ takes: [] });
    const r = await m.run();
    expect(r.err).toBe("");
    expect(r.out).toMatch(new RegExp(`serve +changed: ran .*serve --bg ${m.port}`));
    expect(r.out).toMatch(new RegExp(`remoteHost +changed: set to ${HOST}`));
    expect(r.out).toMatch(/board +changed: restarted/);
    expect(r.out).toContain(`https://${HOST}`);
    expect(m.served()).toHaveLength(1);
    expect(m.restarts()).toEqual(["--user try-restart ringmaster-previews.service ringmaster-board.service"]);
    // the previews' addresses moved with the name
    expect(r.out).toMatch(/previews .*serve --bg --set-path \/preview 4790/);
    // the rest of the config is kept, and its permissions
    expect(m.mode()).toBe(0o600);
    expect(m.json()).toEqual({ ...JSON.parse(m.written), remoteHost: HOST });

    const again = await m.run();
    expect(again.out).toContain("Nothing needed changing.");
    expect(m.served()).toHaveLength(1);
    expect(m.restarts()).toHaveLength(1);
  });
  it("sets remoteHost alone when the board is served already", async () => {
    const m = await machine({ serves: web("http://localhost:PORT") });
    const r = await m.run();
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/serve +already leads to the board/);
    expect(m.json().remoteHost).toBe(HOST);
    expect(m.served()).toEqual([]);
  });
  it("adds the board beside what is served on another port", async () => {
    const m = await machine({ serves: web("http://127.0.0.1:8123", 8443), remoteHost: HOST });
    expect((await m.run()).code).toBe(0);
    expect(m.served()).toHaveLength(1);
  });
});

describe("Tailscale isn't ready: it says which, and the fix, and changes nothing", () => {
  const cases: [string, Setup, string, string][] = [
    ["not installed", { cli: "missing" }, "Tailscale isn't installed", "https://tailscale.com/download"],
    ["not where the config says", { config: JSON.stringify({ tailscale: { cli: "/nonexistent/tailscale" } }) }, "can't run Tailscale at /nonexistent/tailscale", "correct tailscale.cli"],
    ["not running", { state: null, cli: "on PATH" }, "Tailscale isn't running", "sudo systemctl enable --now tailscaled"],
    ["not running, a daemon of the person's own", { state: null }, "Tailscale isn't running", "start the tailscaled that listens on"],
    ["signed out", { state: { BackendState: "NeedsLogin" }, cli: "on PATH" }, "Tailscale is signed out", "sudo tailscale up"],
    ["turned off", { state: { BackendState: "Stopped" }, cli: "on PATH" }, "Tailscale is turned off", "sudo tailscale up"],
    ["waiting for approval", { state: { BackendState: "NeedsMachineAuth" } }, "waiting for approval", "https://login.tailscale.com/admin/machines"],
    ["no tailnet name", { state: { BackendState: "Running", Self: { DNSName: "" } } }, "no tailnet name", "https://login.tailscale.com/admin/dns"],
  ];
  it.each(cases)("%s", async (_n, setup, why, fix) => {
    const m = await machine(setup);
    const r = await m.run();
    expect(r.code).toBe(1);
    expect(r.err).toContain(why);
    expect(r.err).toMatch(/^ {2}fix: /m);
    expect(r.err).toContain(fix);
    expect(r.out).not.toContain("https://");
    untouched(m);
  });
});

describe("what it won't do for you", () => {
  it("replace something else served at that address", async () => {
    const m = await machine({ serves: web("http://127.0.0.1:3000") });
    const r = await m.run();
    expect(r.code).toBe(1);
    expect(r.err).toContain("already serves something else (http://127.0.0.1:3000)");
    expect(r.err).toContain(`serve --bg ${m.port}`);
    untouched(m);
  });
  it("show a board that Funnel puts on the internet", async () => {
    const m = await machine({ serves: { ...web("http://127.0.0.1:PORT"), AllowFunnel: { [`${HOST}:443`]: true } }, remoteHost: HOST });
    const r = await m.run();
    expect(r.code).toBe(1);
    expect(r.err).toContain("whole internet");
    untouched(m);
  });
  it("say it's set up when a Funnel comes on while it serves", async () => {
    const m = await machine({ onServe: `echo '${JSON.stringify({ ...web("http://127.0.0.1:PORT"), AllowFunnel: { [`${HOST}:443`]: true } })}' | sed "s/PORT/$3/" > "$(dirname "$0")/../serve.json"` });
    const r = await m.run();
    expect(r.code).toBe(1);
    expect(r.err).toContain("whole internet");
    expect(r.err).toContain("--set-path=/ off");
    expect(m.config()).toBe(m.written);
  });
  it.each([["plain HTTP", { HTTP: true }], ["a TCP forward", { TCPForward: "127.0.0.1:22" }]])("take port 443 from %s", async (what, tcp) => {
    const m = await machine({ serves: { ...web("http://127.0.0.1:PORT"), TCP: { 443: tcp } }, remoteHost: HOST });
    const r = await m.run();
    expect(r.code).toBe(1);
    expect(r.err).toContain(`already serves ${what}`);
    untouched(m);
  });
  it("change a remoteHost that names another machine", async () => {
    const m = await machine({ serves: web("http://127.0.0.1:PORT"), remoteHost: "desk.example-tail.ts.net" });
    const r = await m.run();
    expect(r.code).toBe(1);
    expect(r.err).toContain(`remoteHost is desk.example-tail.ts.net, but this machine is ${HOST}`);
    untouched(m);
  });
  it("set up the machine from an eval's scratch team", async () => {
    const m = await machine({ config: '{ "scratch": true }', cli: "on PATH" });
    const r = await m.run();
    expect(r.code).toBe(1);
    expect(r.err).toContain("scratch team");
    untouched(m);
    expect(fs.existsSync(path.join(m.d, "calls"))).toBe(false); // Tailscale isn't even asked
  });
  it("write over a config it can't read", async () => {
    const m = await machine({ config: '{ "designer": "Sam", }', cli: "on PATH" });
    const r = await m.run();
    expect(r.code).toBe(1);
    expect(r.err).toContain("can't read");
    untouched(m);
  });
});

describe("a step that fails leaves remoteHost unset and gives the fix", () => {
  it("serving needs root: that one command with sudo, no standing rights", async () => {
    const m = await machine({ onServe: `{ echo "sending serve config: Access denied: serve config denied" >&2; exit 1; }`, cli: "on PATH" });
    const r = await m.run();
    expect(r.code).toBe(1);
    expect(r.err).toContain(`fix: sudo tailscale serve --bg ${m.port}\n`);
    expect(m.config()).toBe(m.written);
  });
  it("HTTPS isn't on for the tailnet: the link Tailscale gives, though its CLI exits 0", async () => {
    const m = await machine({ onServe: `{ echo "Serve is not enabled on your tailnet."; echo "         https://login.tailscale.com/f/serve?node=n1"; exit 0; }` });
    const r = await m.run();
    expect(r.code).toBe(1);
    expect(r.err).toContain("open https://login.tailscale.com/f/serve?node=n1 and turn it on");
    expect(m.config()).toBe(m.written);
  });
  it("the config can't be written", async () => {
    const m = await machine({ serves: web("http://127.0.0.1:PORT") });
    fs.chmodSync(m.d, 0o555);
    try {
      const r = await m.run();
      expect(r.code).toBe(1);
      expect(r.err).toContain("can't write");
      expect(r.err).toContain(`add "remoteHost": "${HOST}"`);
    } finally { fs.chmodSync(m.d, 0o755); }
  });
  it.each([["just served", {}, true], ["served before", { serves: web("http://127.0.0.1:PORT") }, false]])("a later step fails with the board %s: the command that takes it off only if this run put it there, and never run", async (_n, setup, undo) => {
    const m = await machine(setup);
    fs.writeFileSync(path.join(m.d, "calls"), "");
    fs.chmodSync(m.d, 0o555);
    try {
      const r = await m.run();
      expect(r.code).toBe(1);
      expect(r.err).toContain("can't write");
      expect(/or undo what it served: .*serve --https=443 --set-path=\/ off/.test(r.err)).toBe(undo);
      expect(fs.readFileSync(path.join(m.d, "calls"), "utf8")).not.toContain(" off");
      expect(m.served().length).toBe(undo ? 1 : 0);
    } finally { fs.chmodSync(m.d, 0o755); }
  });
  it("anything else: Tailscale's own words", async () => {
    const m = await machine({ onServe: `{ echo "error: no such luck" >&2; exit 1; }` });
    expect((await m.run()).err).toContain("error: no such luck");
    expect(m.config()).toBe(m.written);
  });
});

describe("the board", () => {
  it("isn't running", async () => {
    const m = await machine({ serves: web("http://127.0.0.1:PORT"), remoteHost: HOST, board: false });
    const r = await m.run();
    expect(r.code).toBe(1);
    expect(r.err).toContain(`the board isn't running on port ${m.port}`);
    expect(r.err).toContain("ringmaster doctor");
    untouched(m);
  });
  it("isn't what answers on its port: that is never put on the tailnet", async () => {
    const m = await machine({ other: true });
    const r = await m.run();
    expect(r.code).toBe(1);
    expect(r.err).toContain(`what answers on port ${m.port} isn't the board`);
    untouched(m);
  });
  it("fails one answer without refusing the name: it isn't restarted", async () => {
    const m = await machine({ serves: web("http://127.0.0.1:PORT"), remoteHost: HOST, busy: true });
    const r = await m.run();
    expect([r.code, r.err]).toEqual([0, ""]);
    expect(r.out).toContain("Nothing needed changing.");
    untouched(m);
  });
  it("answers its tailnet name with the refusal of a device not approved (T957): that's the board", async () => {
    const m = await machine({ serves: web("http://127.0.0.1:PORT"), remoteHost: HOST, approves: true });
    const r = await m.run();
    expect([r.code, r.err]).toEqual([0, ""]);
    expect(r.out).toContain("Nothing needed changing.");
    untouched(m);
  });
  it("still refuses the name after the restart (one run by hand)", async () => {
    const m = await machine({ serves: web("http://127.0.0.1:PORT"), remoteHost: HOST, takes: [], restarts: false });
    const r = await m.run();
    expect(r.code).toBe(1);
    expect(r.err).toContain("doesn't know its new name yet");
    expect(r.err).toContain("start it again");
  });
});

it("a file left by an interrupted write doesn't loosen the config's permissions", () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "t956-")), f = path.join(d, "c.json");
  fs.writeFileSync(`${f}.${process.pid}.tmp`, "half", { mode: 0o644 });
  writeJson(f, { a: 1 }, 0o600);
  expect(fs.statSync(f).mode & 0o777).toBe(0o600);
  expect(fs.readFileSync(f, "utf8")).toBe('{\n  "a": 1\n}\n');
  writeJson(f, { a: 1 }, 0o660); // whatever the umask
  expect(fs.statSync(f).mode & 0o777).toBe(0o660);
});

describe("the QR code", () => {
  it("draws two modules to a character: black on white in colour, the light ones drawn without", () => {
    const rows = [[true, true, false, false], [true, false, true, false], [true, false, true, false]];
    expect(qrLines(rows, true)).toEqual(["\x1b[38;5;16;48;5;231m█▀▄ \x1b[0m", "\x1b[38;5;16;48;5;231m▀ ▀ \x1b[0m"]);
    expect(qrLines(rows, false)).toEqual([" ▄▀█", "▄█▄█"]);
  });
});

describe("the PM's guard", () => {
  it.each(["ringmaster phone", "node core/phone.mjs", "node /h/current/core/phone.mjs"])("refuses %s piped into what hides its refusal", (c) => {
    for (const into of ["tail", "head", "grep"]) {
      expect([into, gatePipedToTail(`${c} 2>&1 | ${into} -3`)]).toEqual([into, into]);
      expect(fixInPlace(`${c} | ${into} -3`).deny).toMatch(/so ringmaster's own is hidden/);
    }
    expect(fixInPlace(c)).toEqual({});
    // its usage changes nothing
    for (const a of ["--help", "extra"]) expect(gatePipedToTail(`${c} ${a} | tail -3`)).toBe("");
  });
});
