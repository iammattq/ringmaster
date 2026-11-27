// RM3: the board on the phone, laptop-direct. `tailscale serve` on this machine proxies https://<remoteHost> (its
// tailnet name, in the machine config) to the board on 127.0.0.1. `ringmaster doctor` asks Tailscale what it serves
// and says whether that name leads to the board.
import { spawnSync } from "node:child_process";

/** What `tailscale serve status --json` says about the board on `port` behind `host`: a line for doctor. */
export function phoneLine(host, port, status) {
  if (!host) return "phone     not set up (remoteHost in the machine config, behind tailscale serve)";
  if (status === null) return `phone     https://${host}: can't ask Tailscale (not installed, not running, or elsewhere: tailscale.cli and tailscale.socket in the machine config)`;
  const web = status?.Web ?? {};
  const site = web[`${host}:443`] ?? web[host];
  const proxy = site?.Handlers?.["/"]?.Proxy ?? "";
  const ok = new RegExp(`^(https?://)?(127\\.0\\.0\\.1|localhost):${port}/?$`).test(proxy);
  if (ok) return `phone     https://${host} → the board (tailscale serve)`;
  return `phone     https://${host}: tailscale serve doesn't lead to the board on port ${port}${proxy ? ` (it serves ${proxy})` : ""}: tailscale serve --bg ${port}`;
}

/** How to run Tailscale's CLI: the machine config's `tailscale: { cli, socket }` (a user-space install keeps both
 *  outside the defaults), else `tailscale` on PATH and its default socket. */
export function tailscaleArgs(cfg = {}, ...args) {
  return { cmd: cfg.cli || "tailscale", args: [...(cfg.socket ? ["--socket", cfg.socket] : []), ...args] };
}

/** Tailscale's serve config, or null when it can't be asked. */
export function serveStatus(cfg = {}) {
  const { cmd, args } = tailscaleArgs(cfg, "serve", "status", "--json");
  const r = spawnSync(cmd, args, { encoding: "utf8", timeout: 5000 });
  if (r.status !== 0 || r.error) return null;
  try { return JSON.parse(r.stdout || "{}"); } catch { return null; }
}
