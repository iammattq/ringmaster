// Hidden members' screens (T289): a member `ringmaster team` started hidden runs in a tmux session (core/open-window
// --tmux), which its registry entry names (STATE/sessions.json, `tmux: { server, session }`). The board's Watch shows that
// session's screen (GET /api/screen), read-only; Open terminal attaches a real terminal to it (POST /api/terminal), from
// the laptop only. The PM too (T346): `ringmaster pm` runs it in a tmux session of its own, which <state>/pm.json names
// (core/pm-restart.mjs recordPm), listed here as PM_WATCH while that very process runs.
import { execFile } from "node:child_process";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { stateFor } from "../paths.mjs";
import { readJson } from "../queue-lib.mjs";
import { proc } from "../proc.mjs";

const OPEN_WINDOW = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "open-window");
const TMUX = () => process.env.RINGMASTER_BOARD_TMUX || "tmux";
const TAILSCALE = () => process.env.RINGMASTER_BOARD_TAILSCALE || "tailscale";

/** The name the PM is watched by (T346): its In progress card's, the board's `PM`. */
export const PM_WATCH = "PM";
const isTmux = (t) => Boolean(t) && typeof t.server === "string" && typeof t.session === "string";

/** The project's hidden members: name → its tmux { server, session }, from the registry; and the PM (PM_WATCH) when
 *  <state>/pm.json names its tmux session and the process it records still runs (the same start time: not a reused
 *  pid). No prototype, so a member named like an Object method (`constructor`, `toString`) is simply not there.
 *  `p`: core/proc.mjs (tests). */
export function hiddenOf(name, p = proc) {
  const out = Object.create(null);
  const state = stateFor(name);
  for (const e of readJson(state + "/sessions.json", {}).members ?? []) {
    const t = e?.tmux;
    if (typeof e?.name === "string" && isTmux(t)) out[e.name] = { server: t.server, session: t.session };
  }
  const pm = readJson(state + "/pm.json", null);
  if (isTmux(pm?.tmux) && Number(pm.pid) > 0 && pm.start && p.alive(Number(pm.pid), pm.start)) out[PM_WATCH] = { server: pm.tmux.server, session: pm.tmux.session };
  return out;
}

/** A hidden member's screen now: its pane's visible lines with their colours (ANSI escapes, `capture-pane -e`), and its
 *  width. `{ error }` when the board doesn't know the member as hidden, or its session is gone. */
export function capture(projectName, member) {
  const t = hiddenOf(projectName)[member];
  if (!t) return Promise.resolve({ error: `${member || "that member"} isn't running hidden` });
  return new Promise((resolve) => {
    execFile(TMUX(), ["-L", t.server, "display-message", "-p", "-t", `=${t.session}:`, "#{pane_width}"], { timeout: 3000 }, (err, width) => {
      if (err) return resolve({ error: `${member}'s tmux session isn't running` });
      execFile(TMUX(), ["-L", t.server, "capture-pane", "-p", "-e", "-t", `=${t.session}:`], { timeout: 3000, maxBuffer: 4 << 20 }, (err2, text) => {
        if (err2) return resolve({ error: `${member}'s tmux session isn't running` });
        const r = { text: String(text).replace(/\n+$/, ""), cols: Number(String(width).trim()) || null, at: new Date().toISOString() };
        // the PM's (T618): the command that attaches to its session, for the phone's Open in Termius
        resolve(member === PM_WATCH ? { ...r, attach: attachOf(t) } : r);
      });
    });
  });
}

/** The command that attaches a terminal to a tmux session on its own server (T618). The names come from pm.json or the
 *  registry; quoted for the shell where they hold anything but plain name characters. */
export function attachOf(t) {
  const q = (x) => (/^[A-Za-z0-9_.@%+=:,\/-]+$/.test(x) ? x : `'${x.replace(/'/g, `'\\''`)}'`);
  return `tmux -L ${q(t.server)} attach -t ${q(t.session)}`;
}

/** Whether the laptop takes SSH (T618), for the phone's Open in Termius on the PM's Watch: `{ on, via, user, host }`.
 *  Tailscale SSH is on when `tailscale debug prefs` says RunSSH (an unofficial interface: `tailscale status --json`
 *  doesn't carry it; any failure or output it can't read is off); sshd when something listens on the SSH port. `user`
 *  is the OS's, `host` the tailnet name (`tailscale status --json` Self.DNSName, no trailing dot), else the hostname. */
export async function readSsh({ run = runOut, port = Number(process.env.RINGMASTER_BOARD_SSH_PORT) || 22 } = {}) {
  const json = async (args) => { try { return JSON.parse(await run(TAILSCALE(), args)); } catch { return null; } };
  const [prefs, status, sshd] = await Promise.all([json(["debug", "prefs"]), json(["status", "--json"]), listening(port)]);
  const tailscale = prefs?.RunSSH === true;
  const dns = typeof status?.Self?.DNSName === "string" ? status.Self.DNSName.replace(/\.$/, "") : "";
  return { on: tailscale || sshd, via: tailscale ? "tailscale" : sshd ? "sshd" : null, user: os.userInfo().username, host: dns || os.hostname() };
}
const runOut = (cmd, args) => new Promise((resolve, reject) => execFile(cmd, args, { timeout: 3000, maxBuffer: 4 << 20 }, (e, out) => (e ? reject(e) : resolve(String(out)))));
const listening = (port) => new Promise((resolve) => {
  const s = net.connect({ host: "127.0.0.1", port });
  const end = (v) => { s.destroy(); resolve(v); };
  s.setTimeout(1000, () => end(false));
  s.once("connect", () => end(true));
  s.once("error", () => end(false));
});

/** readSsh, cached (T618): the last answer at once, never waiting on a read; a read starts when the answer is older than
 *  `ms` (30 s) and none runs, so at most one per 30 s. Null until the first read lands. */
export function sshCache({ read = readSsh, ms = 30_000, now = Date.now } = {}) {
  let value = null, at = -Infinity, running = false;
  return () => {
    if (!running && now() - at >= ms) {
      running = true; at = now();
      read().then((v) => { value = v; }, () => { value = { on: false, via: null, user: os.userInfo().username, host: os.hostname() }; }).finally(() => { running = false; });
    }
    return value;
  };
}

/** Whether a proxy says it forwarded this request, as `tailscale serve` does with everything it passes on. The Host alone
 *  doesn't tell: it passes on the one the client named, localhost included (T957). */
export const forwarded = (req) => ["forwarded", "x-forwarded-for", "x-forwarded-host", "x-forwarded-proto", "x-real-ip", "tailscale-user-login"].some(k => req.headers[k] !== undefined);

/** Whether a request comes from the laptop itself: its Host is localhost or 127.0.0.1 at the board's port, its Origin
 *  (if any) too, no proxy says it forwarded it (`tailscale serve`, the phone's way in, comes from 127.0.0.1 too, but with
 *  the tailnet name as its Host), and its socket is the loopback. */
export function fromLaptop(req, port) {
  const local = [`localhost:${port}`, `127.0.0.1:${port}`];
  const h = String(req.headers.host ?? "").toLowerCase();
  const o = req.headers.origin;
  if (!local.includes(h)) return false;
  if (o !== undefined && !local.map(x => `http://${x}`).includes(String(o).toLowerCase())) return false;
  if (forwarded(req)) return false;
  const a = req.socket?.remoteAddress ?? "";
  return a === "127.0.0.1" || a === "::1" || a === "::ffff:127.0.0.1";
}

/** Open terminal: a window of the machine's terminal running `tmux attach` on the member's session, through
 *  core/open-window in a unit of its own (so a board restart leaves it open). Closing it detaches; the member runs on. */
export function openTerminal(projectName, member) {
  const t = hiddenOf(projectName)[member];
  if (!t) return Promise.resolve({ error: `${member || "that member"} isn't running hidden` });
  const unit = `ringmaster-watch-${t.session}-${Date.now()}`.replace(/[^A-Za-z0-9_.-]/g, "-");
  const args = ["--title", `${t.session} (attached)`, "--service", unit, "--with-e", "--", TMUX(), "-L", t.server, "attach-session", "-t", `=${t.session}`];
  return new Promise((resolve) => {
    // its environment without the board's TMUX, so the attach never takes itself for a nested one
    const { TMUX: _t, TMUX_PANE: _p, ...env } = process.env;
    execFile(process.env.RINGMASTER_OPEN_WINDOW || OPEN_WINDOW, args, { env, encoding: "utf8", timeout: 15000 }, (e, _out, err) => {
      if (!e) return resolve({ ok: true });
      const why = e.killed ? "no answer in 15 s" : String(err ?? "").trim().split("\n").pop() || e.message;
      resolve({ error: `couldn't open a terminal: ${why}` });
    });
  });
}
