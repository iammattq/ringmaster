// Settings' Computers (T991, GET /api/computers): the PC and the Mac that run this computer's jobs, and what has to be
// right here before another computer can be added.
//   Their jobs come from heavy's cards, which every project on this computer shares. Whether one answers comes from a
//   connection to its SSH port, closed again without logging in: one a minute at most, and only while somebody looks.
import { execFile } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { endedCard, jobs, line } from "../heavy.mjs";
import { macHost } from "../machine.mjs";
import { projectPaths, stateFor } from "../paths.mjs";
import { leadsToBoard, tailscaleArgs, typed } from "../phone.mjs";
import { estimateSecs, jobLine } from "./waiting.mjs";

/** A command's output, or null when it fails or takes longer than `timeout`. */
const said = (cmd, args, timeout = 4000) => new Promise((done) => {
  const child = execFile(cmd, args, { encoding: "utf8", timeout, maxBuffer: 16 << 20 }, (e, out) => done(e ? null : out));
  child.stdin?.end();
});
const json = (text) => { try { return JSON.parse(text); } catch { return null; } };

const CONNECT_MS = 5000;
/** Whether a host's SSH port answers: "yes", "off" (its network says nothing is there), "no", or "unknown" when it is
 *  reached through another computer, which a plain connection can't try. */
export async function knock(host, ssh = process.env.HEAVY_SSH || "ssh") {
  if (!/^[\w.@:][\w.@:-]*$/.test(host)) return "no";
  const g = await said(ssh, ["-G", host]); // reads the SSH settings: no connection
  const of = (k) => new RegExp(`^${k} (.+)$`, "m").exec(g ?? "")?.[1];
  if (!of("hostname")) return "no";
  if (of("proxyjump") || of("proxycommand")) return "unknown";
  return new Promise((done) => {
    const s = net.connect({ host: of("hostname"), port: Number(of("port") ?? 22) });
    const end = (v) => { s.destroy(); done(v); };
    s.setTimeout(CONNECT_MS, () => end("no"));
    s.on("connect", () => end("yes"));
    s.on("error", (e) => end([e, ...(e.errors ?? [])].some((x) => /^(EHOSTUNREACH|EHOSTDOWN)$/.test(x.code)) ? "off" : "no"));
  });
}

/** `knock`, each host's answer kept a minute, and one asked at a time. sshd counts a connection that never logs in
 *  against its address, and refuses one that makes many: one a minute stays far below that. */
export function knocker({ ask = knock, ms = 60_000, now = Date.now } = {}) {
  const last = new Map();
  return (host) => {
    const l = last.get(host);
    if (l && now() - l.at < ms) return l.answer;
    const answer = ask(host).catch(() => "no");
    last.set(host, { at: now(), answer });
    return answer;
  };
}

const RUNS_BYTES = 512 << 10;
/** A project's latest runs, from the end of heavy's record: the whole can be megabytes, and an estimate asks the last few. */
function latestRuns(name) {
  let fd;
  try {
    fd = fs.openSync(path.join(stateFor(name), "heavy-times.jsonl"), "r");
    const { size } = fs.fstatSync(fd), from = Math.max(0, size - RUNS_BYTES), b = Buffer.alloc(size - from);
    const text = b.toString("utf8", 0, fs.readSync(fd, b, 0, b.length, from));
    return text.split("\n").slice(from ? 1 : 0).map(json).filter(Boolean);
  } catch { return []; } finally { if (fd !== undefined) fs.closeSync(fd); }
}
/** A PC job's estimate while it runs, or its place in the line while it waits, as the watchdog gives them to a member's card. */
const going = (j, name) => {
  if (j.machine !== "pc") return j;
  if (j.state === "running") return { ...j, est: name ? estimateSecs(latestRuns(name), j) : null };
  return { ...j, place: line("pc").findIndex((t) => Number(t.split("-")[1]) === j.pid) + 1 };
};

/** The PC and the Mac in the machine's settings, as Settings lists them. A project can name a PC of its own, whose jobs'
 *  cards say "pc" too: they aren't this one's.
 *  @returns {Promise<import("../types").Computer[]>} */
export async function computers({ machine, projects, reach, cards = jobs(), now = Date.now() }) {
  const known = projects.map(({ name, root }) => { const p = projectPaths(root); return { name, config: p.config, dirs: [path.resolve(root), p.team].filter(Boolean) }; });
  const projectOf = (tree) => known.find((p) => p.dirs.some((d) => tree === d || tree.startsWith(d + path.sep)));
  const listed = [
    { id: "pc", name: "PC", host: machine.pc, takes: (c) => !c.heavy?.pc || c.heavy.pc === machine.pc },
    { id: "mac", name: "Mac", host: macHost(machine), takes: (c) => !!c.ios },
  ].filter((m) => typeof m.host === "string" && m.host);
  return Promise.all(listed.map(async ({ id, name, host, takes }) => {
    const mine = cards.filter((j) => j.machine === id && !endedCard(j)).map((j) => ({ ...j, of: projectOf(j.tree) })).filter((j) => id !== "pc" || !j.of || takes(j.of.config))
      .map((j) => going(j, j.of?.name)).sort((a, b) => (a.state === "running" ? 0 : 1) - (b.state === "running" ? 0 : 1) || (a.place || Infinity) - (b.place || Infinity) || String(a.since).localeCompare(String(b.since)));
    const busy = mine.some((j) => j.state === "running"), answers = busy ? "yes" : await reach(host);
    return {
      id, name, old: true,
      state: busy ? "busy" : { yes: "ready", off: "off", unknown: "unknown" }[answers] ?? "unreachable",
      jobs: mine.map((j) => ({ line: jobLine(j, now) + (j.state === "running" || j.place ? "" : " · waiting its turn"), project: j.of?.name })),
      projects: known.filter((p) => takes(p.config)).map((p) => p.name),
    };
  }));
}

/** Whether Tailscale Funnel has the board's address open to the whole internet, which `ringmaster join-line` refuses too. A
 *  `tailscale funnel` still running in a terminal is listed apart, under Foreground. */
const funnelOn = (host, served) => [served, ...Object.values(served?.Foreground ?? {})].some((s) => Object.entries(s?.AllowFunnel ?? {}).some(([at, on]) => on && at.startsWith(`${host}:`)));

/** The three things a computer needs before it can be added, in the order to put them right: Tailscale leads to this board,
 *  a phone is approved, and a passkey for the board's Tailscale address is saved. `why` when one isn't met.
 *  @returns {Promise<import("../types").ComputerCheck[]>} */
export async function checks({ machine, host, port, phones, keys }) {
  const ask = (...a) => { const { cmd, args } = tailscaleArgs(machine.tailscale, ...a); return said(cmd, args).then(json); };
  const tailscale = async () => {
    if (!host) return "The board has no Tailscale address yet";
    const [status, served] = await Promise.all([ask("status", "--json", "--peers=false"), ask("serve", "status", "--json")]);
    if (!status) return "Tailscale isn’t answering";
    if (status.BackendState !== "Running") return "Tailscale is off or signed out";
    if (String(status.Self?.DNSName ?? "").replace(/\.$/, "").toLowerCase() !== host) return `This computer isn’t ${host} on Tailscale now`;
    if (funnelOn(host, served)) {
      // the board's own address: what `ringmaster phone` says too. Another port or a terminal's funnel: only the person knows what it's for
      const own = served.AllowFunnel?.[`${host}:443`];
      return { why: "Tailscale Funnel is on, so part of this computer is open to the whole internet",
        fix: own ? { say: "It turns Funnel off for the board’s address, and keeps the board there:", run: typed(machine.tailscale, "serve", "--bg", String(port)) }
          : { say: "It lists what’s open. Turn that off, and stop any “tailscale funnel” left running in a terminal:", run: typed(machine.tailscale, "funnel", "status") } };
    }
    return leadsToBoard(host, port, served) ? "" : `https://${host} doesn’t lead to this board`;
  };
  const saved = keys.keys ?? []; // none with no file
  const passkey = keys.state === "bad" ? `The saved passkeys can’t be used: ${keys.why}`
    : saved.some((k) => host && k.origin === `https://${host}`) ? "" : saved.length ? "The saved keys are for another address" : "No passkey is saved yet";
  const all = { tailscale: await tailscale(), phone: phones ? "" : "No phone is approved yet", passkey };
  return Object.entries(all).map(([id, why]) => ({ id, ok: !why, ...(why && (why.why ? why : { why })) }));
}

const LINE = fileURLToPath(new URL("../join/line.mjs", import.meta.url));
/** The line to paste on a new computer, as `ringmaster join-line` prints it: { line } or why there is none, { error, fix }.
 *  It looks the script up online, so many asking at once wait for one run. */
export function joinLines({ command = [process.execPath, LINE] } = {}) {
  const running = new Map();
  const run = (system) => new Promise((done) => execFile(command[0], [...command.slice(1), system], { encoding: "utf8", timeout: 170_000 }, (e, out, err) => {
    const line = out.trim();
    if (!e && line && !line.includes("\n")) return done({ line });
    const [, error, fix] = /^ringmaster join-line: (.+)\n {2}fix: (.+)$/m.exec(err) ?? [];
    if (!error) console.error(`board: ringmaster join-line failed: ${e?.killed ? "it took too long" : err.trim().split("\n").at(-1) || e?.message || "it printed no line"}`);
    done(error ? { error, fix } : { error: "The line couldn’t be made", fix: "see what this prints on the board’s computer: ringmaster join-line" });
  }));
  return (system) => {
    if (!running.has(system)) running.set(system, run(system).finally(() => running.delete(system)));
    return running.get(system);
  };
}
