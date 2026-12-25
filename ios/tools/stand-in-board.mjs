// A board for the simulator to sign in to: the real server with a made-up project and a registered key, behind https at
// studio.localhost, as Tailscale puts a real one. node ios/tools/stand-in-board.mjs <folder> (its cert.pem and key.pem are
// there): writes <folder>/port, and <folder>/requests.log, which says how each request was let in, never with what.
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import path from "node:path";
import { passkey } from "../../test/helpers/passkey.ts";

const NAME = "studio.localhost", root = fs.realpathSync(process.argv[2]), repo = `${root}/Trailhead`, keys = `${root}/etc/press-keys.json`;
const put = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true, mode: 0o755 }); fs.writeFileSync(f, JSON.stringify(v), { mode: 0o644 }); };
put(`${repo}/.ringmaster/config.json`, { name: "Trailhead" });
put(`${repo}/.ringmaster/team-status.json`, { updated: new Date().toISOString(), people: [], done: [] });
put(`${repo}/.ringmaster/decisions.json`, {
  decide: [
    { id: "D-12", title: "How long do saved maps stay on the phone?", q: "Saved maps take space. People can always save them again.", rec: "30 days: long enough for a season’s walks", options: ["30 days: long enough for a season’s walks", "Until they’re deleted"] },
    { id: "D-T41", title: "Merge the snow line on the map?", q: "It shows where the snow starts. Its review passed.", rec: "Merge", options: ["Merge", "Hold"], branch: "feature/t41-snow-line", head: "0123456789abcdef0123456789abcdef01234567" },
  ],
  look: [], run: [],
});
put(keys, { keys: [passkey("ES256", `https://${NAME}`).entry], cutover: {} });
put(`${root}/machine.json`, { designer: "Sam", computer: "studio", projects: [repo], remoteHost: NAME });

const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("RINGMASTER_")));
Object.assign(env, { RINGMASTER_CONFIG: `${root}/machine.json`, RINGMASTER_HARNESS: `${root}/h`, RINGMASTER_STATE: `${root}/state`, RINGMASTER_STATE_ROOT: `${root}/state`, RINGMASTER_BOARD_DIST: path.join(import.meta.dirname, "../../board/dist"), RINGMASTER_NOTIFY: "off" });
const board = spawn(process.execPath, [path.join(import.meta.dirname, "../../test/helpers/keyed-board.mjs"), keys], { env, stdio: ["ignore", "pipe", "pipe"] });
const port = await new Promise((done, failed) => {
  let out = "";
  for (const s of [board.stdout, board.stderr]) s.on("data", (d) => { out += d; const m = /localhost:(\d+)/.exec(out); if (m) done(Number(m[1])); });
  board.on("exit", () => failed(new Error(`the board didn’t start: ${out}`)));
});
for (const s of ["SIGTERM", "SIGINT"]) process.on(s, () => { board.kill(); process.exit(); });

const note = (req, status) => {
  const h = req.headers, by = h["x-board-app"] ? "app" : h.cookie ? "cookie" : "nothing";
  fs.appendFileSync(`${root}/requests.log`, `${status} ${req.method} ${req.url} by=${by} origin=${h.origin ? "yes" : "no"}\n`);
};
const on = (req, answer) => {
  const r = http.request({ host: "127.0.0.1", port, method: req.method, path: req.url, headers: { ...req.headers, "x-forwarded-for": "100.64.0.2", "x-forwarded-proto": "https" } }, answer);
  r.on("error", () => req.socket.destroy());
  return r;
};
const door = https.createServer({ cert: fs.readFileSync(`${root}/cert.pem`), key: fs.readFileSync(`${root}/key.pem`) }, (req, res) => {
  req.pipe(on(req, (r) => { note(req, r.statusCode); res.writeHead(r.statusCode, r.headers); r.pipe(res); }));
});
door.on("upgrade", (req, socket) => {
  const r = on(req, (no) => { note(req, no.statusCode); socket.end(`HTTP/1.1 ${no.statusCode} No\r\nconnection: close\r\n\r\n`); });
  r.on("upgrade", (yes, inner, head) => {
    note(req, 101);
    socket.write(`HTTP/1.1 101 Switching Protocols\r\n${Object.entries(yes.headers).map(([k, v]) => `${k}: ${v}`).join("\r\n")}\r\n\r\n`);
    if (head.length) socket.write(head);
    for (const [a, b] of [[socket, inner], [inner, socket]]) { a.pipe(b); a.on("error", () => b.destroy()); a.on("close", () => b.destroy()); }
  });
  r.end();
});
// a Mac lets anyone open 443 only on every address at once, so what doesn't come from the Mac itself is dropped
door.prependListener("connection", (s) => { if (!["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(s.remoteAddress)) s.destroy(); });
door.listen({ port: 443, host: "::" }, () => fs.writeFileSync(`${root}/port`, String(port)));
