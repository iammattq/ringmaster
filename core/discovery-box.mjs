#!/usr/bin/env node
// The box a discovery worker runs in (T1042): the system's own limit on what it can write, read and reach. The whole
// Claude process is inside it, so its file tools and its shell commands meet the same limit; no instruction, hook or
// permission rule is what holds it. As a Codex worker's sandbox does (core/codex-worker-config.mjs), made here with
// bubblewrap, since Claude Code's own sandbox holds its shell alone.
//
//   can write    the idea's folder, the run's scratch folder, and Claude's own config folder of this worker (its
//                conversation, kept for the next round). /tmp is a small one of its own, gone with the box.
//   can read     the system's programs, the project, its data folder, the studies' pages, Ringmaster's code. Nothing
//                else of the machine is there: not the home folder, another project, the harness's state, a sign-in, a
//                socket. Secrets inside those folders (SECRET) are covered by an empty file, and so are a repo's
//                remotes, which can hold a token.
//   can reach    Anthropic's API and nothing else (for research, its web search too: relayRefusal). The box has no network at all; a relay outside it (startRelay)
//                answers on one socket, forwards the two calls Claude makes and puts the sign-in on itself, so there is
//                none in the box to read. The board, the PC and the web can't be reached from inside.
//
// A box that can't be made (no bubblewrap, not Linux) is a worker that doesn't start: boxProblem says why. Stopping bwrap
// ends everything in the box, whatever it started (its own process space, --die-with-parent).
//
//   node core/discovery-box.mjs inner <port> <socket> -- <command…>   inside the box: joins 127.0.0.1:<port> to the
//                                                                     relay's socket, then runs the command
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { claudeDir, machine, readClaudeLogin } from "./board/usage-collect.mjs";
import { isMain } from "./queue-lib.mjs";

const HERE = fileURLToPath(import.meta.url);
/** This copy of Ringmaster's code: the box runs its hooks and its bridge from here. */
export const CODE = path.dirname(path.dirname(HERE));
/** Where the bridge listens inside the box, and where the relay's socket is there. */
export const PORT = 4099, SOCKET = "/run/relay.sock";

/** File names that hold secrets (tool-guard.mjs ASKER_SECRETS says the same of what the asker may read). */
export const SECRET = /^(\.env(\..*)?|\.envrc|\.dev\.vars(\..*)?|\.netrc|\.npmrc|\.pypirc|\.git-credentials|\.?credentials(\.json)?|service-account.*\.json|id_(rsa|dsa|ecdsa|ed25519).*|.*\.(pem|key|p12|pfx|keystore|jks))$/i;

const real = (p) => { try { return fs.realpathSync(p); } catch { return ""; } };
const inside = (p, root) => p === root || p.startsWith(root + path.sep);

/** Why no box can be made here, or "". */
export function boxProblem({ platform = process.platform, run = spawnSync } = {}) {
  if (platform !== "linux") return "A discovery worker needs a system limit on what it can write, and this computer has none Ringmaster can use (Linux with bubblewrap only)";
  const r = run("bwrap", ["--unshare-user", "--unshare-net", "--ro-bind", "/", "/", "--", "/usr/bin/true"], { encoding: "utf8", timeout: 10_000 });
  if (r.error?.code === "ENOENT") return "A discovery worker needs bubblewrap (the bwrap command) to hold what it can write, and it isn't installed here";
  return r.status === 0 ? "" : `A discovery worker's box can't be made here: ${String(r.error?.message ?? r.stderr ?? "").trim().split("\n").at(-1) || `bwrap exited ${r.status}`}`;
}

/** What is covered in the readable folders `roots`: { secrets, sockets, gits }, real paths. `gits`: each repo's .git folder.
 *  node_modules is skipped for its size. Throws when a folder can't be listed: what isn't looked at isn't shown. */
export function covered(roots) {
  const secrets = new Set(), sockets = new Set(), gits = new Set(), seen = new Set();
  const walk = (dir) => {
    if (seen.has(dir)) return;
    seen.add(dir);
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (e.name === ".git") gits.add(p);
        else if (e.name !== "node_modules") walk(p);
      } else if (e.isSocket()) sockets.add(p);
      else if (SECRET.test(e.name)) {
        // a link is covered where it leads, when that is in the box at all
        const at = e.isSymbolicLink() ? real(p) : p;
        if (at && roots.some(r => inside(at, r))) secrets.add(at);
      }
    }
  };
  for (const r of roots) walk(r);
  return { secrets: [...secrets], sockets: [...sockets], gits: [...gits] };
}

/** A repo's config with only what git needs to read it: no remote, credential, header or address. */
export const plainGitConfig = (text) => {
  let keep = false;
  return String(text).split("\n").filter(l => { const m = /^\s*\[\s*([\w.-]+)/.exec(l); if (m) keep = ["core", "extensions"].includes(m[1].toLowerCase()); return keep && !/^\s*(sshcommand|askpass|hookspath|fsmonitor)\b/i.test(l); }).join("\n").trimEnd() + "\n";
};

/**
 * bwrap's arguments for one worker. `write`: the folders it can write, the first its working folder; each is made, and
 * must not be a link. `read`: folders and files bound read-only at their own path. `home`: its HOME, an empty folder that
 * can't be written. `keep`: a folder outside the box for the plain git configs. `env`: its whole environment.
 */
export function boxArgs({ write, read, home, socket, keep, env = {}, command }) {
  const writable = write.map(w => {
    fs.mkdirSync(w, { recursive: true, mode: 0o700 });
    if (real(w) !== path.resolve(w)) throw new Error(`${w} is a link, or in one: a worker's folder is never reached through one`);
    return path.resolve(w);
  });
  const reads = [...new Set(read.map(real).filter(Boolean))];
  for (const w of writable) for (const r of reads) if (inside(r, w)) throw new Error(`${w} holds ${r}, which a worker may only read`);
  const dirs = reads.filter(r => fs.statSync(r).isDirectory());
  const hide = covered(dirs.filter(d => !dirs.some(o => o !== d && inside(d, o))));
  const args = [
    "--unshare-user", "--unshare-all", "--disable-userns", "--die-with-parent", "--new-session", "--clearenv", "--hostname", "discovery",
    ...Object.entries({ PATH: "/usr/local/bin:/usr/bin", HOME: home, LANG: "C.UTF-8", TERM: "dumb", ...env }).flatMap(([k, v]) => ["--setenv", k, String(v)]),
    "--ro-bind", "/usr", "/usr", ...["bin", "lib", "lib64", "sbin"].flatMap(d => { try { return ["--symlink", fs.readlinkSync(`/${d}`), `/${d}`]; } catch { return ["--ro-bind-try", `/${d}`, `/${d}`]; } }),
    ...["ssl", "ca-certificates", "pki", "passwd", "group", "nsswitch.conf", "localtime", "ld.so.cache", "fonts", "alternatives"].flatMap(f => ["--ro-bind-try", `/etc/${f}`, `/etc/${f}`]),
    "--proc", "/proc", "--dev", "/dev", "--size", String(256 * 1024 * 1024), "--tmpfs", "/tmp", "--dir", home,
    // a folder before the ones inside it, so none is laid over
    ...[...reads].sort((a, b) => a.length - b.length).flatMap(r => ["--ro-bind", r, r]),
  ];
  for (const f of [...hide.secrets, ...hide.sockets]) args.push("--ro-bind", "/dev/null", f);
  hide.gits.forEach((g, i) => {
    const plain = path.join(keep, `git-${i}`);
    let text = "";
    try { text = fs.readFileSync(path.join(g, "config"), "utf8"); } catch { return; }
    fs.mkdirSync(keep, { recursive: true, mode: 0o700 });
    fs.writeFileSync(plain, plainGitConfig(text), { mode: 0o600 });
    args.push("--ro-bind", plain, path.join(g, "config"));
    if (fs.existsSync(path.join(g, "FETCH_HEAD"))) args.push("--ro-bind", "/dev/null", path.join(g, "FETCH_HEAD"));
    if (fs.existsSync(path.join(g, "logs"))) args.push("--tmpfs", path.join(g, "logs"), "--remount-ro", path.join(g, "logs"));
  });
  for (const w of writable) args.push("--bind", w, w);
  // the root last: every folder made only to hold a bind (the home folder too) can't be written either
  return [...args, "--ro-bind", socket, SOCKET, "--remount-ro", "/", "--chdir", writable[0], "--", ...command];
}

/** The two calls the relay forwards. */
const CALLS = new Set(["/v1/messages", "/v1/messages/count_tokens"]);
/** A picture's or a document's source that is in the message itself. Any other is fetched by Anthropic's servers: from an
 *  address (`url`), which would carry out whatever the worker wrote in it, or from the account's files (`file`). */
const HELD = new Set(["base64", "text", "content"]);
/** The first source in `content` (a message's, a tool result's, a document's) that isn't in the message, or "". A tool
 *  call's input is words, not a source: it isn't looked at. */
function fetched(content) {
  for (const b of Array.isArray(content) ? content : [content]) {
    if (!b || typeof b !== "object") continue;
    if (b.source !== undefined && b.type !== "tool_use" && typeof b.source === "object" && b.source && !HELD.has(b.source.type)) return String(b.source.type);
    const in_ = fetched(b.source?.content) || fetched(b.content);
    if (in_) return in_;
  }
  return "";
}
/** Why a request from the box isn't forwarded, or "": Claude's own two calls only, and none that has Anthropic's servers
 *  open an address, run code or call another server for it. `search` (research): a web search is let through, which sends
 *  Anthropic's search the words looked for and opens no address the worker names. */
export function relayRefusal(method, url, body, { search = false } = {}) {
  const at = new URL(url, "http://box").pathname;
  if (method !== "POST" || !CALLS.has(at)) return `${method} ${at} isn't open to a discovery worker`;
  let j;
  try { j = JSON.parse(body); } catch { return "not a message"; }
  if (!j || typeof j !== "object" || Array.isArray(j)) return "not a message";
  if (j.mcp_servers !== undefined || j.container !== undefined) return "a discovery worker calls no other server";
  const tool = (Array.isArray(j.tools) ? j.tools : []).find(t => t?.type !== undefined && t.type !== "custom" && !(search && /^web_search_\d{8}$/.test(t.type)));
  if (tool) return `the tool ${tool.type} isn't open to a discovery worker`;
  const from = fetched(j.system) || (Array.isArray(j.messages) ? j.messages : []).map(m => fetched(m?.content)).find(Boolean);
  return from ? `a picture or document from a ${from} isn't open to a discovery worker` : "";
}

/**
 * The relay: answers on `socket` (a path only this user can open), forwards CALLS to Anthropic with the machine's sign-in,
 * and drops whatever sign-in the box sent. The sign-in is read at each call, held for it and never written. `refresh` is
 * asked for a new one when it has run out. Resolves { close }.
 */
export function startRelay({ socket, login = () => readClaudeLogin(), refresh = renewLogin, env = process.env, upstream = "https://api.anthropic.com", search = false, log = (_l) => {} }) {
  const to = new URL(upstream), send = to.protocol === "http:" ? http.request : https.request;
  const sign = async () => {
    if (env.ANTHROPIC_API_KEY) return { "x-api-key": env.ANTHROPIC_API_KEY };
    let l = await login();
    if (l?.expiresAt && l.expiresAt < Date.now() + 60_000) { await refresh(); l = await login(); }
    return l?.token ? { authorization: `Bearer ${l.token}` } : null;
  };
  const server = http.createServer((req, res) => {
    const chunks = [];
    let size = 0;
    const no = (code, message) => { log(`refused: ${message}`); if (!res.headersSent) res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify({ type: "error", error: { type: "permission_error", message } })); };
    req.on("data", c => { size += c.length; if (size <= 40 * 1024 * 1024) chunks.push(c); });
    req.on("error", () => {});
    req.on("end", async () => {
      try {
        if (size > 40 * 1024 * 1024) return no(413, "too large");
        const said = Buffer.concat(chunks).toString("utf8"), why = relayRefusal(req.method, req.url, said, { search });
        if (why) return no(403, why);
        const body = Buffer.from(JSON.stringify(JSON.parse(said))); // what was checked is what goes: a name given twice is read one way
        const signed = await sign();
        if (!signed) return no(401, "Claude Code isn't signed in on this computer");
        const { host: _h, authorization: _a, "x-api-key": _k, cookie: _c, connection: _n, "content-length": _l, "transfer-encoding": _t, "proxy-authorization": _p, ...rest } = req.headers;
        const beta = String(rest["anthropic-beta"] ?? "").split(",").map(s => s.trim()).filter(Boolean);
        if (signed.authorization && !beta.includes("oauth-2025-04-20")) beta.push("oauth-2025-04-20");
        const up = send({ hostname: to.hostname, port: to.port || undefined, path: req.url, method: "POST", headers: { ...rest, "content-type": "application/json", ...(beta.length ? { "anthropic-beta": beta.join(",") } : {}), ...signed, "content-length": body.length } }, r => {
          res.writeHead(r.statusCode ?? 502, r.headers);
          r.pipe(res);
          r.on("error", () => res.destroy());
        });
        up.on("error", e => (res.headersSent ? res.destroy() : no(502, `Anthropic couldn't be reached (${e.code ?? e.message})`)));
        res.on("close", () => up.destroy());
        up.end(body);
      } catch (e) { no(500, String(e.message ?? e)); }
    });
  });
  return new Promise((resolve, reject) => {
    fs.rmSync(socket, { force: true });
    server.once("error", reject);
    server.listen(socket, () => {
      fs.chmodSync(socket, 0o600);
      resolve({ close: () => { server.close(); server.closeAllConnections?.(); fs.rmSync(socket, { force: true }); } });
    });
  });
}

let renewed = 0;
/** Has Claude Code renew its own sign-in (it does before a call, when it has run out): one tiny call outside the box, with
 *  no tools, at most every five minutes. */
function renewLogin() {
  if (Date.now() - renewed < 5 * 60_000) return;
  renewed = Date.now();
  const bin = claudeBinary();
  if (bin) return new Promise(done => { const c = spawn(bin, ["-p", "--model", "haiku", "--safe-mode", "--tools", "", "--no-session-persistence", "Reply ok"], { stdio: "ignore", cwd: os.tmpdir(), timeout: 60_000 }); c.on("error", done); c.on("close", done); });
}

/** Claude's own program, not a script that finds it (the box has neither the home folder nor a version manager): its
 *  real path, or "". */
export function claudeBinary(env = process.env, home = os.homedir()) {
  const program = (f) => { const at = f && real(f); if (!at) return ""; try { const fd = fs.openSync(at, "r"), b = Buffer.alloc(4); fs.readSync(fd, b, 0, 4, 0); fs.closeSync(fd); return b.toString("latin1") === "\x7fELF" ? at : ""; } catch { return ""; } };
  const dirs = [...String(env.PATH ?? "").split(":").filter(Boolean), path.join(home, ".local/bin")];
  for (const f of [env.RINGMASTER_CLAUDE, ...dirs.map(d => path.join(d, "claude"))]) { const at = program(f); if (at) return at; }
  const r = spawnSync("mise", ["which", "claude"], { encoding: "utf8", timeout: 10_000, env: { ...env, PATH: [...dirs, "/usr/bin"].join(":") } });
  return program(String(r.stdout ?? "").trim());
}

/** The designer's own guide for every session, or "": bound over the worker's own config folder. */
export const designersGuide = () => real(path.join(claudeDir(machine()), "CLAUDE.md"));

/** Inside the box: 127.0.0.1:<port> joined to the relay's socket, then the command, whose exit is the box's. */
function inner(port, socket, command) {
  const server = net.createServer(c => { const up = net.connect(socket); c.pipe(up).pipe(c); c.on("error", () => up.destroy()); up.on("error", () => c.destroy()); });
  server.listen(Number(port), "127.0.0.1", () => {
    const child = spawn(command[0], command.slice(1), { stdio: "inherit" });
    child.on("error", e => { console.error(`discovery box: ${e.message}`); process.exit(127); });
    child.on("exit", (code, signal) => process.exit(code ?? 128 + (os.constants.signals[signal] ?? 0)));
  });
  server.on("error", e => { console.error(`discovery box: ${e.message}`); process.exit(126); });
  for (const s of ["SIGTERM", "SIGINT"]) process.on(s, () => {});
}

if (isMain(import.meta.url)) {
  const [cmd, port, socket, dash, ...command] = process.argv.slice(2);
  if (cmd !== "inner" || dash !== "--" || !command.length) { console.error("usage: node core/discovery-box.mjs inner <port> <socket> -- <command…>"); process.exit(2); }
  inner(port, socket, command);
}
