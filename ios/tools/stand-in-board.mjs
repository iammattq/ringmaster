// A board for the simulator to sign in to: the real server with a made-up project and a registered key, behind https at
// studio.localhost, as Tailscale puts a real one. node ios/tools/stand-in-board.mjs <folder> [push|drop|approve|studies] (its cert.pem and key.pem
// are there; push: with one item for each kind of button a notification has, for push.sh): writes <folder>/port, and <folder>/requests.log, which says how each request was let in, never with what.
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import path from "node:path";
import { projectPaths } from "../../core/paths.mjs";
import { passkey } from "../../test/helpers/passkey.ts";

const NAME = "studio.localhost", root = fs.realpathSync(process.argv[2]), repo = `${root}/Trailhead`, keys = `${root}/etc/press-keys.json`;
const push = process.argv[3] === "push" ? {
  decide: [{ id: "D-15", title: "Show the ferry times on the map?", q: "They change twice a year.", rec: "Yes" }, { id: "D-8", title: "Sort the trails by length?", q: "By name now.", rec: "Yes" }],
  look: [{ id: "L-7", title: "The snow line in winter colours", what: "The map with the snow line drawn." }, { id: "L-8", title: "The trail list, sorted by length", what: "The list on a phone.", for: "D-8" }, { id: "L-9", title: "The new trail signs", what: "Three signs." }],
  run: [{ id: "R-3", title: "Plug in the walking watch", what: "It needs its cable once.", commands: [] }],
  runs: [{ id: "W-1", title: "eng4 has said nothing for an hour", what: "It may be stuck.", commands: [] }],
} : { decide: [], look: [], run: [], runs: [] };
// approve: a look and its merge, which one press answers (approve.sh)
if (process.argv[3] === "approve") {
  push.look.push({ id: "L-T42", title: "New trail signs", what: "Three signs, drawn again.", for: "D-T42", branch: "feature/t42-trail-signs" });
  push.decide.push({ id: "D-T42", title: "Merge the new trail signs?", q: "Their review passed.", rec: "Merge", options: ["Merge", "Hold"], branch: "feature/t42-trail-signs" });
}
const put = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true, mode: 0o755 }); fs.writeFileSync(f, JSON.stringify(v), { mode: 0o644 }); };
// a look is shown only when its branch is there and its picture is newer than that (core/looks.mjs)
if (push.look.length) {
  fs.mkdirSync(repo, { recursive: true });
  const git = (...a) => execFileSync("git", ["-C", repo, "-c", "user.name=Sam", "-c", "user.email=sam@example.com", ...a], { encoding: "utf8" }).trim();
  git("init", "-q", "-b", "main"); git("commit", "-q", "--allow-empty", "-m", "The map");
  for (const l of push.look) {
    Object.assign(l, { branch: l.branch ?? `feature/${l.id.toLowerCase()}`, verifiedAt: git("rev-parse", "HEAD"), screenshot: `${root}/${l.id}.png`, target: "http://localhost/" });
    const merge = push.decide.find((d) => d.id === l.for); if (merge) merge.head = l.verifiedAt;
    git("branch", l.branch); fs.writeFileSync(l.screenshot, l.id);
  }
}
put(`${repo}/.ringmaster/config.json`, { name: "Trailhead" });
put(`${repo}/.ringmaster/team-status.json`, { updated: new Date().toISOString(), people: [], done: [] });
put(`${repo}/.ringmaster/decisions.json`, {
  decide: [
    { id: "D-12", title: "How long do saved maps stay on the phone?", q: "Saved maps take space. People can always save them again.", rec: "30 days: long enough for a season’s walks", options: ["30 days: long enough for a season’s walks", "Until they’re deleted"] },
    { id: "D-T41", title: "Merge the snow line on the map?", q: "It shows where the snow starts. Its review passed.", rec: "Merge", options: ["Merge", "Hold"], branch: "feature/t41-snow-line", head: "0123456789abcdef0123456789abcdef01234567" },
    ...push.decide,
  ],
  look: push.look, run: push.run,
});
if (push.runs.length) {
  const at = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString(), p = projectPaths(repo);
  put(p.watch, { runs: push.runs });
  // a question that was asked on: its second answer goes by Q9, which only its thread has
  put(p.questions, [{ id: "Q8", at: at(50), text: "Which trails are open in winter?" }, { id: "Q9", at: at(20), text: "And with children?", followUp: "Q8" }]);
  put(p.questionAnswers, { Q8: { at: at(48), text: "Four of them: the lake loop, both forest trails and the ferry path." }, Q9: { at: at(18), text: "The lake loop. It is flat, two miles long, and has a warm hut half way." } });
}
// drop: an idea with a chat, one with a task on it, and one that is dropped from under its open chat (drop.sh)
if (process.argv[3] === "drop") {
  const at = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString(), p = projectPaths(repo);
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  put(p.questions, [{ id: "Q1", brainstorm: true, at: at(90), text: "Kites that fold flat" }, { id: "Q2", followUp: "Q1", at: at(80), text: "And the string?" }, { id: "Q5", brainstorm: true, at: at(70), text: "Paper boats" }, { id: "Q7", brainstorm: true, at: at(60), text: "A lantern for the porch" }]);
  put(p.questionAnswers, { Q1: { at: at(88), text: "Use thin rods." }, Q2: { at: at(78), text: "Cotton holds best." }, Q5: { at: at(68), text: "Wax them." }, Q7: { at: at(58), text: "Tin, with a lid." } });
  put(p.next, [{ id: "T20", text: "Fold the boats from wax paper", at: at(50), question: "Q5" }]);
}
put(keys, { keys: [passkey("ES256", `https://${NAME}`).entry], cutover: {} });
put(`${root}/machine.json`, { designer: "Sam", computer: "studio", projects: [repo], remoteHost: NAME, previewsDir: `${root}/previews` });

// what the server and studies.mjs keep, read or run by a default under the home folder is in this one: never this computer's own
const home = `${root}/home`, claude = `${root}/claude`; fs.mkdirSync(home, { recursive: true });
fs.writeFileSync(claude, "#!/bin/sh\nexit 1\n", { mode: 0o755 }); // no answer is made here
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(RINGMASTER_|HEAVY_|CLAUDE_|CODEX_|ANTHROPIC_|XDG_)/.test(k)));
Object.assign(env, { RINGMASTER_CONFIG: `${root}/machine.json`, RINGMASTER_HARNESS: `${root}/h`, RINGMASTER_STATE: `${root}/state`, RINGMASTER_STATE_ROOT: `${root}/state`, RINGMASTER_BOARD_DIST: path.join(import.meta.dirname, "../../board/dist"), RINGMASTER_NOTIFY: "off", HOME: home, RINGMASTER_IDEAS_DIR: `${root}/ideas`, RINGMASTER_USAGE_DIR: `${root}/usage`, RINGMASTER_CLAUDE: claude });
// studies: ideas with something to answer (studies.mjs), made with the board's own places, never this computer's
if (process.argv[3] === "studies") execFileSync(process.execPath, [path.join(import.meta.dirname, "studies.mjs"), repo], { env, stdio: "inherit" });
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
