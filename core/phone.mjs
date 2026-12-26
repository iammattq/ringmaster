#!/usr/bin/env node
// RM3: the board on the phone, laptop-direct. `tailscale serve` on this machine proxies https://<remoteHost> (its
// tailnet name, in the machine config) to the board on 127.0.0.1. `ringmaster doctor` asks Tailscale what it serves
// and says whether that name leads to the board.
//
//   ringmaster phone   (T956) sets that up and shows the address with a QR code to scan. It changes only what isn't right
//                      yet, naming each change: tailscale serve, `remoteHost`, and a restart of a board that started
//                      before its name was set, and of the previews with it. It never replaces something else served at that address. What it can't
//                      do itself it says, with the fix, and exits 1. The address carries a pairing code (T957), which
//                      approves the phone that opens it: once, within ten minutes (core/board/devices.mjs).
//
// PHONE_SYSTEMCTL (tests): the systemctl that restarts them.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import { fileURLToPath } from "node:url";
import { devicesDir, newCode, spaced } from "./board/devices.mjs";
import { label } from "./launchd.mjs";
import { set } from "./machine.mjs";
import { MACHINE, MACHINE_FILE } from "./paths.mjs";
import { isMain } from "./queue-lib.mjs";

/** What Tailscale serves at https://<host>/: its handler, or undefined. */
const rootHandler = (host, status) => {
  const web = status?.Web ?? {}, h = host.toLowerCase();
  return (web[`${h}:443`] ?? web[h])?.Handlers?.["/"];
};

/** Whether https://<host> leads to the board on `port`, from what `tailscale serve status --json` says. */
export const leadsToBoard = (host, port, status) =>
  new RegExp(`^(https?://)?(127\\.0\\.0\\.1|localhost):${port}/?$`).test(rootHandler(host, status)?.Proxy ?? "");

/** What `tailscale serve status --json` says about the board on `port` behind `host`: a line for doctor. */
export function phoneLine(host, port, status) {
  if (!host) return "phone     not set up (remoteHost in the machine config, behind tailscale serve)";
  if (status === null) return `phone     https://${host}: can't ask Tailscale (not installed, not running, or elsewhere: tailscale.cli and tailscale.socket in the machine config)`;
  if (leadsToBoard(host, port, status)) return `phone     https://${host} → the board (tailscale serve)`;
  const proxy = rootHandler(host, status)?.Proxy ?? "";
  return `phone     https://${host}: tailscale serve doesn't lead to the board on port ${port}${proxy ? ` (it serves ${proxy})` : ""}: tailscale serve --bg ${port}`;
}

/** How to run Tailscale's CLI: the machine config's `tailscale: { cli, socket }` (a user-space install keeps both
 *  outside the defaults), else `tailscale` on PATH and its default socket. */
export function tailscaleArgs(cfg = {}, ...args) {
  return { cmd: cfg.cli || "tailscale", args: [...(cfg.socket ? ["--socket", cfg.socket] : []), ...args] };
}

const tailscale = (cfg, timeout, ...a) => {
  const { cmd, args } = tailscaleArgs(cfg, ...a);
  return spawnSync(cmd, args, { encoding: "utf8", timeout, stdio: ["ignore", "pipe", "pipe"] });
};

/** Tailscale's serve config, or null when it can't be asked. */
export function serveStatus(cfg = {}) {
  const r = tailscale(cfg, 5000, "serve", "status", "--json");
  if (r.status !== 0 || r.error) return null;
  try { return JSON.parse(r.stdout || "{}"); } catch { return null; }
}

/** Something the person has to put right: what's wrong, and the fix (`undo`: the command that takes back what was served). */
export class Stop extends Error {
  constructor(why, fix) { super(why); this.fix = fix; }
}

const word = (s) => (/^[\w./:=@-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`);
/** A Tailscale command as the person types it, with the machine config's CLI and socket. */
export const typed = (cfg, ...a) => { const { cmd, args } = tailscaleArgs(cfg, ...a); return [cmd, ...args].map(word).join(" "); };

/** This machine's tailnet name, once Tailscale is installed, running and signed in; else a Stop with the fix. `warn` is told
 *  when Tailscale runs without a network device of its own (T957). */
export function tailnetName(cfg = {}, mac = false, warn = (_line) => {}) {
  // a daemon of the person's own (tailscale.socket) needs no root; the system's does, on Linux
  const sudo = mac || cfg.socket ? "" : "sudo ";
  const r = tailscale(cfg, 5000, "status", "--json", "--peers=false");
  if (/^(ENOENT|EACCES)$/.test(r.error?.code)) throw cfg.cli
    ? new Stop(`can't run Tailscale at ${cfg.cli}`, `correct tailscale.cli in ${MACHINE_FILE}, or remove it to use the one on PATH`)
    : new Stop("Tailscale isn't installed", `install it from https://tailscale.com/download, or if it's somewhere else set "tailscale": { "cli": "<path>" } in ${MACHINE_FILE}`);
  let s = null;
  if (r.status === 0) try { s = JSON.parse(r.stdout); } catch {}
  if (!s) throw new Stop("Tailscale isn't running", cfg.socket ? `start the tailscaled that listens on ${cfg.socket}, or correct tailscale.socket in ${MACHINE_FILE}`
    : mac ? "open the Tailscale app" : "sudo systemctl enable --now tailscaled");
  const state = s.BackendState;
  if (state === "Stopped") throw new Stop("Tailscale is turned off", `${sudo}${typed(cfg, "up")}`);
  if (state === "NeedsLogin" || state === "NoState") throw new Stop("Tailscale is signed out", `${sudo}${typed(cfg, "up")}`);
  if (state === "NeedsMachineAuth") throw new Stop("this machine is waiting for approval on your tailnet", "approve it at https://login.tailscale.com/admin/machines");
  if (state !== "Running") throw new Stop(`Tailscale isn't ready (${state})`, "wait a moment");
  const name = String(s.Self?.DNSName ?? "").replace(/\.$/, "").toLowerCase();
  // the board takes a remoteHost of this shape alone (core/board/server.mjs)
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(name)) throw new Stop("this machine has no tailnet name", "turn on MagicDNS at https://login.tailscale.com/admin/dns");
  // it then hands whatever a device sends to any port here on to localhost, where the board asks for no approval
  if (s.TUN === false) warn("warning     Tailscale runs in userspace networking here: a device on your tailnet can open the board's own port without being approved. Run tailscaled without --tun=userspace-networking, or allow port 443 alone to this machine in the tailnet's access rules");
  return name;
}

/** Makes https://<host> lead to the board, unless it does already. True when it changed something. */
function serve(cfg, host, port) {
  const cmd = typed(cfg, "serve", "--bg", String(port));
  /** Whether the address leads to the board, privately and over HTTPS; a Stop when something is in the way. */
  const ready = () => {
    const now = serveStatus(cfg);
    if (now === null) throw new Stop("Tailscale won't say what it serves", `see what this prints: ${typed(cfg, "serve", "status")}`);
    const there = rootHandler(host, now), tcp = now.TCP?.["443"];
    const what = there?.Proxy || there?.Path || (there ? "a page" : "");
    if (now.AllowFunnel?.[`${host}:443`]) throw new Stop(`https://${host} is open to the whole internet (Tailscale Funnel${what ? `, serving ${what}` : ""}), and the board must not be`, `${cmd}   (turns Funnel off for that address and puts the board there${what && !leadsToBoard(host, port, now) ? ` in place of ${what}` : ""})`);
    if (tcp && !tcp.HTTPS) throw new Stop(`port 443 on ${host} already serves ${tcp.HTTP ? "plain HTTP" : "a TCP forward"}, and the board needs HTTPS there`, `move that to another port (${typed(cfg, "serve", "status")} lists it)`);
    if (leadsToBoard(host, port, now)) return true;
    if (there) throw new Stop(`https://${host} already serves something else (${what})`, `${cmd}   (puts the board there instead)`);
    return false;
  };
  if (ready()) return false;
  // where HTTPS isn't on for the tailnet yet, the CLI prints a link and waits for it to be opened: 15 s, then say so
  const r = tailscale(cfg, 15_000, "serve", "--bg", String(port));
  if (ready()) return true;
  const said = `${r.stdout ?? ""}\n${r.stderr ?? ""}`.trim();
  if (/access denied|--operator/i.test(said)) throw new Stop("Tailscale only lets root change what it serves", `sudo ${cmd}`);
  const link = /https:\/\/login\.tailscale\.com\/\S+/.exec(said)?.[0];
  if (link) throw new Stop("your tailnet doesn't have HTTPS turned on yet", `open ${link} and turn it on`);
  throw new Stop(`\`${cmd}\` didn't work${said ? `:\n${said}` : ""}`, "run it yourself and see what it says");
}

/** What answers on `port` to a request for `host`: { code, board } (0 for nothing; `board` when its words are the board's:
 *  its version, or at its tailnet name that this caller isn't an approved phone, T957). */
const ask = (port, host) => new Promise((resolve) => {
  const none = () => resolve({ code: 0, board: false });
  const r = http.get({ host: "127.0.0.1", port, path: "/api/version", headers: { host }, timeout: 2000 }, (res) => {
    let t = "";
    res.on("data", (d) => { if ((t += d).length > 1e6) r.destroy(); });
    res.on("error", none);
    res.on("end", () => { let v = null; try { v = JSON.parse(t); } catch {} resolve({ code: res.statusCode, board: (res.statusCode === 200 && Array.isArray(v?.pages)) || (res.statusCode === 403 && v?.unpaired === true) }); });
  });
  r.on("error", none);
  r.on("timeout", () => { r.destroy(); none(); });
});

/** Stops unless it's the board on `port`: nothing else may be put on the tailnet. */
async function boardRuns(port) {
  const { code, board } = await ask(port, `localhost:${port}`);
  if (!board) throw new Stop(code ? `what answers on port ${port} isn't the board` : `the board isn't running on port ${port}`, "ringmaster doctor   (says what's wrong with its service)");
}

/** Restarts the services that read remoteHost as they start, the ones that are running: never one beside a board run by hand. */
function restartServices(mac) {
  if (mac) for (const n of ["previews", "board"]) spawnSync(process.env.RINGMASTER_LAUNCHCTL || "launchctl", ["kickstart", "-k", `gui/${process.getuid()}/${label(n)}`], { timeout: 10_000 });
  else spawnSync(process.env.PHONE_SYSTEMCTL || "systemctl", ["--user", "try-restart", "ringmaster-previews.service", "ringmaster-board.service"], { timeout: 10_000 });
}

/** Checks the board answers at `host`, restarting one that refuses it (421: it started before `remoteHost` was set).
 *  True when it did. */
async function boardTakes(host, port, mac) {
  const first = await ask(port, host), refused = first.code === 421;
  if (first.board) return false;
  if (refused) restartServices(mac);
  for (let i = 0; i < 20; i++) {
    if ((await ask(port, host)).board) return refused;
    await new Promise(r => setTimeout(r, 250));
  }
  if (!refused) throw new Stop(`the board on port ${port} stopped answering`, "ringmaster doctor   (says what's wrong with its service)");
  throw new Stop(`the board on port ${port} doesn't know its new name yet`, "restart it: stop `ringmaster board` and start it again");
}

/** A QR code as terminal lines, two modules to a character. In colour it's black on white whatever the theme; without,
 *  the light modules are drawn, which reads right on a dark terminal. */
export function qrLines(rows, color) {
  const chars = color ? [" ", "▄", "▀", "█"] : ["█", "▀", "▄", " "];
  const out = [];
  for (let y = 0; y < rows.length; y += 2) {
    const line = rows[y].map((top, x) => chars[(top ? 2 : 0) + (rows[y + 1]?.[x] ? 1 : 0)]).join("");
    out.push(color ? `\x1b[38;5;16;48;5;231m${line}\x1b[0m` : line);
  }
  return out;
}

/** What the phone needs, to print: a QR code of the board's address with a new pairing code (T957), then both to type. */
export async function connectText(host, { color = false } = {}) {
  const code = newCode(devicesDir()), url = `https://${host}/pair#${code}`;
  let qr;
  try {
    const { encode } = await import("uqr");
    qr = qrLines(encode(url, { border: 4 }).data, color);
  } catch (e) {
    if (e.code !== "ERR_MODULE_NOT_FOUND") throw e;
    qr = [`(No QR code: its package isn't installed. cd ${word(fileURLToPath(new URL("..", import.meta.url)))} && pnpm install --prod --frozen-lockfile)`];
  }
  return [...qr, "", `https://${host}`, `code ${spaced(code)}`].join("\n");
}

/** `ringmaster phone`: the checks and the setup, a line each through `say`, then the address and its QR code. */
export async function phone({ machine = MACHINE, port, mac = false, color = false, say = console.log }) {
  // a config that doesn't parse reads as empty: writing remoteHost would lose the rest of it
  try { JSON.parse(fs.readFileSync(MACHINE_FILE, "utf8")); }
  catch (e) { if (e.code !== "ENOENT") throw new Stop(`can't read ${MACHINE_FILE}: ${e.message}`, "correct that file"); }
  // an eval's config keeps this machine's Tailscale and board port, so this would change the person's own
  if (machine.scratch) throw new Stop("this is an eval's scratch team, and phone sets up the whole machine", "run it in your own terminal, outside the eval");
  const cfg = machine.tailscale;
  const warnings = [], host = tailnetName(cfg, mac, (l) => warnings.push(l));
  say(`tailscale   on; this machine is ${host}`);
  warnings.forEach(l => say(l));
  const was = String(machine.remoteHost ?? "");
  if (was && was.toLowerCase() !== host) throw new Stop(`remoteHost is ${was}, but this machine is ${host}`, `set "remoteHost": "${host}" in ${MACHINE_FILE}, then restart the board`);
  await boardRuns(port);
  let changed = false;
  const step = (name, did, now, already) => { changed ||= did; say(`${name.padEnd(11)} ${did ? `changed: ${now}` : already}`); };
  const had = leadsToBoard(host, port, serveStatus(cfg));
  try {
    step("serve", serve(cfg, host, port), `ran ${typed(cfg, "serve", "--bg", String(port))}`, `already leads to the board on port ${port}`);
    if (!was) try { set("remoteHost", host); } catch (e) { throw new Stop(`can't write ${MACHINE_FILE}: ${e.message}`, `make it writable, or add "remoteHost": "${host}" to it yourself`); }
    step("remoteHost", !was, `set to ${host} in ${MACHINE_FILE}`, "already set");
    step("board", await boardTakes(host, port, mac), "restarted (and the previews), so it takes that name", "answers at that name");
  } catch (e) {
    // never undone here: the person chooses. --set-path=/ takes off the board alone; without it, every path on 443 goes
    if (e instanceof Stop && !had && leadsToBoard(host, port, serveStatus(cfg))) e.undo = `${typed(cfg, "serve", "--https=443", "--set-path=/", "off")}   (takes the board off https://${host} again)`;
    throw e;
  }
  // a preview's address follows remoteHost (core/previews.mjs previewUrl)
  if (!serveStatus(cfg)?.Web?.[`${host}:443`]?.Handlers?.["/preview"]) say(`previews    their addresses are https://${host}/preview/…, not served yet: ${typed(cfg, "serve", "--bg", "--set-path", "/preview", String(machine.previewsPort || 4790))}   (with sudo if Tailscale says access denied)`);
  if (!changed) say("Nothing needed changing.");
  say(`\n${await connectText(host, { color })}\n\nScan it with the phone's camera. Tailscale has to be on there too, signed in to the same tailnet.\nThe code approves one phone, once, for ten minutes. For Ringmaster on the Home Screen, open it there and type the code.`);
}

if (isMain(import.meta.url)) {
  if (process.argv.length > 2) { console.error("usage: ringmaster phone"); process.exit(2); }
  // doctor.mjs loads this file while it runs, so it's loaded here and not at the top
  const { boardPort } = await import("./doctor.mjs");
  try {
    await phone({ port: boardPort(), mac: (process.env.RINGMASTER_OS || process.platform) === "darwin", color: !!process.stdout.isTTY });
  } catch (e) {
    if (!(e instanceof Stop)) throw e;
    console.error(`ringmaster phone: ${e.message}\n  fix: ${e.fix}\n  then run ringmaster phone again${e.undo ? `\n  or undo what it served: ${e.undo}` : ""}`);
    process.exit(1);
  }
}
