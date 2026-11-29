// Hidden members' screens (T289): a member `ringmaster team` started hidden runs in a tmux session (core/open-window
// --tmux), which its registry entry names (STATE/sessions.json, `tmux: { server, session }`). The board's Watch shows that
// session's screen (GET /api/screen), read-only; Open terminal attaches a real terminal to it (POST /api/terminal), from
// the laptop only. The PM too (T346): `ringmaster pm` runs it in a tmux session of its own, which <state>/pm.json names
// (core/pm-restart.mjs recordPm), listed here as PM_WATCH while that very process runs.
import { execFile } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { stateFor } from "../paths.mjs";
import { readJson } from "../queue-lib.mjs";
import { proc } from "../proc.mjs";

const OPEN_WINDOW = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "open-window");
const TMUX = () => process.env.RINGMASTER_BOARD_TMUX || "tmux";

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
        resolve({ text: String(text).replace(/\n+$/, ""), cols: Number(String(width).trim()) || null, at: new Date().toISOString() });
      });
    });
  });
}

/** Whether a request comes from the laptop itself: its Host is localhost or 127.0.0.1 at the board's port, its Origin
 *  (if any) too, no proxy says it forwarded it (`tailscale serve`, the phone's way in, comes from 127.0.0.1 too, but with
 *  the tailnet name as its Host), and its socket is the loopback. */
export function fromLaptop(req, port) {
  const local = [`localhost:${port}`, `127.0.0.1:${port}`];
  const h = String(req.headers.host ?? "").toLowerCase();
  const o = req.headers.origin;
  if (!local.includes(h)) return false;
  if (o !== undefined && !local.map(x => `http://${x}`).includes(String(o).toLowerCase())) return false;
  for (const k of ["forwarded", "x-forwarded-for", "x-forwarded-host", "x-forwarded-proto", "x-real-ip", "tailscale-user-login"]) if (req.headers[k] !== undefined) return false;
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
