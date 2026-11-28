// The laptop's notifications (T59): each new Your work item as a desktop notification through notify-send (app name
// Ringmaster, the board's icon). A repeat alert (T187) also offers Silence 1 hour, 4 hours and until tomorrow. Clicking it opens the board at the item (notify-send's default action, where the
// notification daemon offers actions; else the notification only shows). Off when notify-send is missing, or when
// RINGMASTER_NOTIFY is "off" (the tests' servers); per project, off while its `desktopNotify` is false (T108, desktopOn).
// On macOS (T272): terminal-notifier when it is installed (Homebrew; clicking opens the board at the item, no Silence
// actions), else osascript's `display notification` (shows only: no click, no actions). Links open with `open` there.
// RINGMASTER_OS: linux or darwin in place of process.platform (tests).
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { readJson } from "../queue-lib.mjs";
import { SILENCES } from "./notify.mjs";

export const ICON = fileURLToPath(new URL("../../board/public/icon-192.png", import.meta.url));

/** notify-send's path when it is installed, else "". */
export function notifySendPath(cmd = "notify-send") {
  const r = spawnSync("sh", ["-c", 'command -v "$1"', "sh", cmd], { encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : "";
}

/** Whether this notify-send takes --action (libnotify 0.7.10 on). */
export function takesActions(cmd) {
  const r = spawnSync(cmd, ["--help"], { encoding: "utf8", timeout: 3000 });
  return /--action/.test(String(r.stdout ?? "") + String(r.stderr ?? ""));
}

const OS = () => process.env.RINGMASTER_OS || process.platform;

/** What sends this machine's notifications: { kind, cmd }, or null when nothing can (Linux without notify-send). */
export function notifier(platform = OS()) {
  if (platform !== "darwin") { const cmd = notifySendPath(); return cmd ? { kind: "notify-send", cmd } : null; }
  const cmd = notifySendPath("terminal-notifier");
  return cmd ? { kind: "terminal-notifier", cmd } : { kind: "osascript", cmd: "osascript" };
}

/** doctor's line for the laptop's notifications: `path` the sender's command ("" none), `kind` which it is. */
export function desktopLine(path, kind = "notify-send") {
  if (kind === "terminal-notifier") return `notify    desktop notifications on (terminal-notifier)`;
  if (kind === "osascript") return `notify    desktop notifications on (osascript: they only show; brew install terminal-notifier to open the board from one)`;
  return path ? `notify    desktop notifications on (notify-send)` : `notify    desktop notifications off: notify-send isn't installed (libnotify)`;
}

/** A Mac's arguments for one notification: terminal-notifier's (a click opens the board at the item), or osascript's
 *  (the title and body as its arguments, so nothing in them needs quoting). */
export function macArgs(n, kind) {
  if (kind === "terminal-notifier") return ["-title", "Ringmaster", "-subtitle", n.title, "-message", n.body, "-open", n.url];
  return ["-e", "on run argv", "-e", 'display notification (item 2 of argv) with title "Ringmaster" subtitle (item 1 of argv)', "-e", "end run", "--", n.title, n.body];
}

/** notify-send's arguments for one notification. */
export function notifyArgs(n, { icon = ICON, actions = true } = {}) {
  // a repeat alert (T187, its `key`) offers its Silences beside Open
  const silences = actions && n.key ? Object.entries(SILENCES).map(([k, label]) => `--action=silence-${k}=${label}`) : [];
  return ["--app-name=Ringmaster", `--icon=${icon}`, ...(actions ? ["--action=default=Open the board"] : []), ...silences, "--", n.title, n.body];
}

/**
 * A sender for the board's notifier, or null when desktop notifications are off.
 * @param {{ via?: { kind: string, cmd: string } | null, cmd?: string, kind?: string, open?: (url: string) => void, run?: typeof spawn, silence?: (n: any, choice: string) => void }} [o]
 *   `silence`: a repeat alert's Silence action (T187), with the choice ("1h", "4h", "tomorrow")
 */
export function desktopSender({ via = process.env.RINGMASTER_NOTIFY === "off" ? null : notifier(), cmd = via?.cmd ?? "", kind = via?.kind ?? "notify-send", open = openUrl, run = spawn, silence = () => {} } = {}) {
  if (!cmd) return null;
  // a Mac's: nothing to wait for (terminal-notifier opens the link itself)
  if (kind !== "notify-send") return (n) => { const c = run(cmd, macArgs(n, kind), { stdio: "ignore" }); c.on?.("error", () => {}); };
  const actions = takesActions(cmd);
  /** @param {{ title: string, body: string, url: string }} n */
  return (n) => {
    const child = run(cmd, notifyArgs(n, { actions }), { stdio: ["ignore", "pipe", "ignore"] });
    let out = "";
    child.stdout?.on("data", (d) => (out += d));
    child.on("error", () => {});
    // with an action, notify-send waits for the click (or the close) and prints the action's name
    child.on("close", () => {
      const a = out.trim();
      if (a === "default") open(n.url);
      else if (a.startsWith("silence-") && n.key) silence(n, a.slice(8));
    });
  };
}

/** Whether a project's desktop notifications are on (T108): `desktopNotify` in its data folder's settings.json, written
 *  by the board's Notifications switch on the laptop; on unless it is false. Read at each send, so the switch counts at once. */
export function desktopOn(data) {
  const set = readJson(`${data}/settings.json`, {});
  return !(set && typeof set === "object" && set.desktopNotify === false);
}

function openUrl(url) {
  const c = spawn(OS() === "darwin" ? "open" : "xdg-open", [url], { stdio: "ignore", detached: true });
  c.on("error", () => {});
  c.unref();
}
