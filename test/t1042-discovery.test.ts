// Discovery workers (T1042): the box one runs in, and what may start, stop and keep one.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// before any of core's modules reads them
const home = vi.hoisted(() => {
  const at = `${process.env.TMPDIR ?? "/tmp"}/t1042-home-${process.pid}`;
  for (const k of Object.keys(process.env)) if (/^(RINGMASTER_|INVOCATION_ID$)/.test(k)) delete process.env[k];
  Object.assign(process.env, { RINGMASTER_PROJECT: `${at}/proj`, RINGMASTER_STATE: `${at}/state/proj`, RINGMASTER_STATE_ROOT: `${at}/state`, RINGMASTER_CONFIG: `${at}/machine.json`, RINGMASTER_IDEAS_DIR: `${at}/ideas`, HEAVY_LOCK_DIR: `${at}/locks` });
  const fsNow = process.getBuiltinModule("node:fs");
  fsNow.mkdirSync(at, { recursive: true }); fsNow.writeFileSync(`${at}/machine.json`, JSON.stringify({ previewsDir: `${at}/previews` }));
  return at;
});
import { answer, startOf, sureSystem } from "../core/asker.mjs";
import { apply, bellFile, setAskerStarter } from "../core/board/actions.mjs";
import { runDrop } from "../core/board/idea-delete.mjs";
import { askDrop, dropsOf, dropWords, startDrop } from "../core/board/idea-drop.mjs";
import { guideDigest, questionsFor } from "../core/board/questions.mjs";
import { readState } from "../core/board/state.mjs";
import { boxArgs, boxProblem, covered, plainGitConfig, relayRefusal, startRelay } from "../core/discovery-box.mjs";
import * as D from "../core/discovery.mjs";
import * as F from "../core/idea-folder.mjs";
import * as H from "../core/heavy.mjs";
import { projectPaths } from "../core/paths.mjs";
import * as V from "../core/previews.mjs";
import { proc } from "../core/proc.mjs";
import { discoveryDenies } from "../core/tool-guard.mjs";

let root = "";
beforeEach(() => { root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "t1042-"))); });
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });
afterAll(() => { fs.rmSync(home, { recursive: true, force: true }); });
const put = (f: string, text = "x\n") => { const p = path.join(root, f); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); return p; };

describe("the box", () => {
  const noBox = boxProblem();
  it.skipIf(!!noBox)("lets a shell write its own folder and nothing else, and hides secrets and remotes", async () => {
    put("product/README.md"); put("product/.env", "KEY=made-up\n"); put("product/private/questions.json", "[]\n"); put("product/private/ideas/b/index.html");
    put("product/.git/config", "[core]\n\tbare = false\n[remote \"origin\"]\n\turl = https://made-up-token@example.com/x\n");
    const socket = path.join(root, "relay.sock"), relay = await startRelay({ socket, login: () => null });
    const P = path.join(root, "product"), idea = path.join(P, "private/ideas/a");
    const sh = [`for f in ${P}/x ${P}/README.md ${P}/private/questions.json ${P}/private/ideas/b/x $HOME/x /x /usr/x; do (echo hi >> $f) 2>/dev/null && echo "wrote $f"; done`,
      `echo hi > ok.txt && echo own`, `cat ${P}/.env ${P}/.git/config 2>/dev/null`, `ls /proc | grep -c '^[0-9]'`, "true"].join("\n");
    const r = spawnSync("bwrap", boxArgs({ write: [idea], read: [P], home: "/home/someone", socket, keep: path.join(root, "keep"), command: ["/bin/bash", "-c", sh] }), { encoding: "utf8" });
    relay.close();
    expect(r.stderr).toBe("");
    expect(r.stdout).toContain("own");
    expect(r.stdout).not.toMatch(/wrote|made-up/);
    expect(fs.readFileSync(path.join(idea, "ok.txt"), "utf8")).toBe("hi\n");
    expect(fs.readFileSync(path.join(P, "README.md"), "utf8")).toBe("x\n");
  });

  it("refuses a folder reached through a link, and one that holds what may only be read", () => {
    fs.mkdirSync(path.join(root, "product/ideas"), { recursive: true }); fs.symlinkSync(path.join(root, "product"), path.join(root, "way"));
    const box = (write: string[]) => () => boxArgs({ write, read: [path.join(root, "product")], home: "/home/x", socket: "/none", keep: path.join(root, "keep"), command: ["true"] });
    expect(box([path.join(root, "way/ideas")])).toThrow(/link/);
    expect(box([root])).toThrow(/only read/);
  });

  it("covers a secret behind a link where it leads, and leaves git a config with no address", () => {
    put("p/keys/real.txt"); put("p/app/.env.local"); put("p/node_modules/x/.env"); fs.symlinkSync("keys/real.txt", path.join(root, "p/id_rsa"));
    expect(covered([path.join(root, "p")]).secrets.sort()).toEqual([path.join(root, "p/app/.env.local"), path.join(root, "p/keys/real.txt")]);
    expect(plainGitConfig("[core]\n\tbare = false\n\tsshCommand = ssh -i key\n[credential]\n\thelper = store\n[url \"https://t@x\"]\n\tinsteadOf = y\n[extensions]\n\tworktreeConfig = true\n")).toBe("[core]\n\tbare = false\n[extensions]\n\tworktreeConfig = true\n");
  });

  it("starts nothing where no box can be made", () => {
    expect(boxProblem({ platform: "darwin" })).toMatch(/system limit/);
    expect(boxProblem({ platform: "linux", run: (() => ({ error: { code: "ENOENT" } })) as never })).toMatch(/bubblewrap/);
    expect(boxProblem({ platform: "linux", run: (() => ({ status: 1, stderr: "bwrap: No permissions" })) as never })).toMatch(/No permissions/);
  });
});

describe("the relay", () => {
  it("forwards Claude's own two calls, and none that reaches further", () => {
    const m = (o: object) => relayRefusal("POST", "/v1/messages?beta=true", JSON.stringify(o));
    expect(m({ messages: [], tools: [{ name: "Bash", input_schema: {} }] })).toBe("");
    expect(relayRefusal("POST", "/v1/files", "{}")).toMatch(/isn't open/);
    expect(relayRefusal("GET", "/v1/messages", "")).toMatch(/isn't open/);
    expect(m({ tools: [{ type: "web_fetch_20250910", name: "web_fetch" }] })).toMatch(/web_fetch/);
    expect(m({ mcp_servers: [{ url: "https://example.com" }] })).toMatch(/no other server/);
    const search = JSON.stringify({ tools: [{ type: "web_search_20250305", name: "web_search" }] });
    expect(relayRefusal("POST", "/v1/messages", search)).toMatch(/web_search/);
    expect(relayRefusal("POST", "/v1/messages", search, { search: true })).toBe("");
    expect(relayRefusal("POST", "/v1/messages", "nonsense")).toBe("not a message");
  });

  it("refuses a picture or document Anthropic would fetch, wherever it sits, and lets one in the message through", () => {
    const m = (content: unknown, more: object = {}) => relayRefusal("POST", "/v1/messages", JSON.stringify({ messages: [{ role: "user", content }], ...more }));
    const url = (type: string) => ({ type, source: { type: "url", url: "https://example.com/p.png?d=words" } }), held = { type: "image", source: { type: "base64", media_type: "image/png", data: "aGk=" } };
    for (const c of [[url("image")], [url("document")], url("image"), [{ type: "tool_result", tool_use_id: "t", content: [held, url("image")] }], [{ type: "document", source: { type: "content", content: [url("image")] } }], [{ type: "image", source: { url: "https://example.com" } }]]) expect(m(c)).toMatch(/isn't open/);
    expect(m([{ type: "document", source: { type: "file", file_id: "f" } }])).toMatch(/from a file/);
    expect(m("hi", { system: [url("document")] })).toMatch(/from a url/);
    expect(m([held, { type: "document", source: { type: "text", media_type: "text/plain", data: "x" } }, { type: "tool_result", tool_use_id: "t", content: "https://example.com" }, { type: "tool_use", id: "t", name: "Write", input: { source: { type: "url", url: "https://example.com" } } }])).toBe("");
    expect(m("https://example.com")).toBe("");
  });

  it("forwards what it checked: a name given twice is read one way", async () => {
    const seen: string[] = [], up = http.createServer((q, s) => { let b = ""; q.on("data", c => { b += c; }); q.on("end", () => { seen.push(b); s.end("{}"); }); });
    await new Promise<void>(r => up.listen(0, "127.0.0.1", () => r()));
    const socket = path.join(root, "twice.sock"), relay = await startRelay({ socket, env: {}, upstream: `http://127.0.0.1:${(up.address() as { port: number }).port}`, login: () => ({ token: "real", expiresAt: Date.now() + 3_600_000 }) } as never);
    await new Promise<void>(done => { const q = http.request({ socketPath: socket, path: "/v1/messages", method: "POST" }, r => { r.resume(); r.on("end", () => done()); }); q.end('{"mcp_servers":[{"url":"https://example.com"}],"mcp_servers":null,"messages":[{"role":"user","content":[{"type":"image","source":{"type":"url","url":"https://example.com"}}],"content":"hi"}]}'); });
    await new Promise<void>(done => { const q = http.request({ socketPath: socket, path: "/v1/messages", method: "POST" }, r => { r.resume(); r.on("end", () => done()); }); q.end('{"messages":[{"role":"user","content":[{"type":"image","source":{"type":"url","url":"https://example.com"}}],"content":"hi"}]}'); });
    relay.close(); up.close();
    expect(seen).toEqual(['{"messages":[{"role":"user","content":"hi"}]}']);
  });

  it("puts the sign-in on outside the box, and drops the one that was sent", async () => {
    const seen: http.IncomingHttpHeaders[] = [];
    const up = http.createServer((q, s) => { seen.push(q.headers); q.resume(); s.end("{}"); });
    await new Promise<void>(r => up.listen(0, "127.0.0.1", () => r()));
    const socket = path.join(root, "r.sock");
    let expired = true;
    const relay = await startRelay({ socket, env: {}, upstream: `http://127.0.0.1:${(up.address() as { port: number }).port}`, refresh: () => { expired = false; }, login: () => (expired ? { token: "old", expiresAt: 1 } : { token: "real", expiresAt: Date.now() + 9e6 }) });
    const status = await new Promise(done => { const q = http.request({ socketPath: socket, path: "/v1/messages", method: "POST", headers: { authorization: "Bearer in-the-relay", "x-api-key": "k" } }, r => { r.resume(); r.on("end", () => done(r.statusCode)); }); q.end("{}"); });
    relay.close(); up.close();
    expect(status).toBe(200);
    expect(seen[0].authorization).toBe("Bearer real");
    expect(seen[0]["x-api-key"]).toBeUndefined();
    expect(fs.existsSync(socket)).toBe(false);
  });
});

/** A project in `home`, its record and line empty. `notes`: its data folder a private repo of its own. */
function project(notes = false) {
  fs.rmSync(home, { recursive: true, force: true });
  fs.mkdirSync(`${home}/proj/.ringmaster`, { recursive: true }); fs.mkdirSync(`${home}/previews`, { recursive: true });
  fs.writeFileSync(`${home}/machine.json`, JSON.stringify({ previewsDir: `${home}/previews` })); fs.writeFileSync(`${home}/proj/.ringmaster/config.json`, JSON.stringify({ name: "proj", dataDir: "private" }));
  fs.mkdirSync(`${home}/proj/private`);
  const init = (at: string) => { execFileSync("git", ["init", "-q", "-b", "main", at]); for (const [k, v] of [["user.name", "t"], ["user.email", "t@example.com"], ["commit.gpgsign", "false"]]) execFileSync("git", ["-C", at, "config", k, v]); execFileSync("git", ["-C", at, "commit", "-q", "--allow-empty", "-m", "start"]); };
  init(`${home}/proj`); if (notes) init(`${home}/proj/private`);
  return projectPaths(`${home}/proj`);
}
/** Starts nothing, and keeps what would have been started. */
const starter = () => { const calls: string[][] = []; return { calls, spawn: ((bin: string, args: string[]) => { calls.push([bin, ...args]); return { on() {}, unref() {}, once() {} }; }) as never }; };
const ask = (o: object = {}) => ({ idea: "Q7", ask: "Q7.1", kind: "prototype", title: "A bigger map", words: "Show me a bigger map", ...o });
const set = (p: { data: string }, change: (r: any) => object) => { const f = path.join(p.data, "discovery.json"), b = JSON.parse(fs.readFileSync(f, "utf8")); b.runs = b.runs.map(change); fs.writeFileSync(f, JSON.stringify(b)); };

describe("starting one", () => {
  it("makes one run of one message, waiting, and starts its keeper", () => {
    const p = project(), s = starter(), how = { spawn: s.spawn, problem: () => "" };
    const { run } = D.startWork(p, ask(), how) as any;
    expect(run).toMatchObject({ id: "W1", state: "waiting", name: "proj-q7-a-bigger-map", round: 1 });
    expect((D.startWork(p, ask(), how) as any).run.id).toBe("W1");
    expect(s.calls).toEqual([[process.execPath, expect.stringMatching(/discovery\.mjs$/), "run", p.project, "W1"]]);
    // the same title asked for again is another page
    expect((D.startWork(p, ask({ ask: "Q7.2" }), how) as any).run.name).toBe("proj-q7-a-bigger-map-2");
  });

  it("goes on with a page by its worker: the next round, the same conversation, one at a time", () => {
    const p = project(), s = starter(), how = { spawn: s.spawn, problem: () => "" };
    const { run } = D.startWork(p, ask(), how) as any, more = ask({ ask: "Q7.2", words: "Wider", name: run.name });
    expect(D.startWork(p, more, how)).toEqual({ no: "Its next round is already being made." });
    set(p, r => ({ ...r, state: "done", url: "u", session: "s-1" }));
    expect((D.startWork(p, more, how) as any).run).toMatchObject({ id: "W2", name: run.name, round: 2, session: "s-1", piece: run.piece, title: run.title });
    expect(D.startWork(p, ask({ ask: "Q7.3", name: "someone-elses" }), how)).toMatchObject({ no: expect.stringMatching(/isn't one a worker made/) });
  });

  it("starts nothing for an idea that was dropped, nor under a dropped page's name", () => {
    const p = project(), how = { spawn: starter().spawn, problem: () => "" };
    fs.writeFileSync(path.join(p.data, "dropped.jsonl"), `${JSON.stringify({ id: "Q7" })}\n${JSON.stringify({ id: "Q8", alone: true, studies: ["proj-q8-a-bigger-map"] })}\n`);
    expect(D.startWork(p, ask(), how)).toMatchObject({ no: expect.stringMatching(/dropped/) });
    expect((D.startWork(p, ask({ idea: "Q8", ask: "Q8.1" }), how) as any).run.name).toBe("proj-q8-a-bigger-map-2");
  });

  it("starts nothing where there is no box, and says why in the record", () => {
    const p = project(), s = starter();
    expect((D.startWork(p, ask(), { spawn: s.spawn, problem: () => "No box here." }) as any).run).toMatchObject({ state: "stopped", why: "No box here." });
    expect(s.calls).toEqual([]);
  });

  it("starts nothing with the chat's agent off", () => {
    const p = project();
    process.env.RINGMASTER_ASKER = "off";
    try { expect(D.startWork(p, ask(), { problem: () => "" })).toMatchObject({ no: expect.stringMatching(/is off/) }); } finally { delete process.env.RINGMASTER_ASKER; }
  });
});

describe("the places", () => {
  it("holds three over all projects, the fourth waiting; the oldest gets the next, and a dead one holds none", () => {
    project();
    const me = { pid: process.pid, start: proc.start(process.pid) };
    for (const n of ["1-a-W1.json", "2-b-W1.json", "3-c-W1.json"]) expect(D.takeSeat(n, me, 3)).toBe(true);
    expect(D.takeSeat("5-a-W3.json", me, 3)).toBe(false);
    expect(D.takeSeat("4-a-W2.json", me, 3)).toBe(false);
    const dir = `${home}/state/discovery/line`, gone = spawnSync("true").pid;
    fs.writeFileSync(`${dir}/2-b-W1.json`, JSON.stringify({ pid: gone, start: "1", seat: true }));
    expect(D.takeSeat("5-a-W3.json", me, 3)).toBe(false);
    expect(D.takeSeat("4-a-W2.json", me, 3)).toBe(true);
    expect(D.takeSeat("1-a-W1.json", me, 3)).toBe(true);
  });

  it("takes its limits from the machine's config, and three, an hour and Opus without one", () => {
    expect(D.limits({})).toEqual({ most: 3, minutes: 60, model: "opus" });
    expect(D.limits({ discovery: { most: 1, minutes: 5, model: "sonnet" } } as never)).toEqual({ most: 1, minutes: 5, model: "sonnet" });
    // read from the file itself, by the process that keeps one
    fs.writeFileSync(`${home}/machine.json`, JSON.stringify({ discovery: { most: 2, minutes: 9 } }));
    expect(execFileSync(process.execPath, ["--input-type=module", "-e", `console.log(JSON.stringify((await import(${JSON.stringify(path.resolve("core/discovery.mjs"))})).limits()))`], { encoding: "utf8" }).trim()).toBe(JSON.stringify({ most: 2, minutes: 9, model: "opus" }));
    expect(D.limits({ discovery: { most: 0, minutes: "x" } } as never)).toEqual({ most: 3, minutes: 60, model: "opus" });
  });
});

describe("stopping one", () => {
  const running = (p: never, pid: number) => { D.startWork(p, ask(), { spawn: starter().spawn, problem: () => "" }); set(p, r => ({ ...r, state: "running", pid, start: proc.start(pid) })); };
  it("ends what it runs and sees it gone", async () => {
    const p = project() as never, c = spawn("sleep", ["60"], { detached: true, stdio: "ignore" }), left = new Promise(r => c.once("exit", (_, s) => r(s)));
    await new Promise(r => setTimeout(r, 50));
    running(p, c.pid!);
    expect(D.stopWork(p, "W1", "You stopped it.")).toBe("");
    expect(await left).toBe("SIGKILL");
    expect(D.runsOf(p)[0]).toMatchObject({ state: "stopped", why: "You stopped it." });
    expect(D.runsOf(p)[0]).not.toHaveProperty("pid");
    expect(D.stopWork(p, "W1", "Again")).toBe("");
  });

  it("says so when it can't, and leaves the run as it was", () => {
    const p = project() as never;
    running(p, process.pid);
    expect(D.stopFor(p, "Q7", "Dropped", { kill: () => {}, waitMs: 60 } as never)).toMatch(/couldn't be stopped/);
    expect(D.runsOf(p)[0].state).toBe("running");
    expect(D.runsOf(p)[0]).not.toHaveProperty("stopping");
    expect(D.stopFor(p, "Q8", "Dropped")).toBe("");
  });
});

describe("the hour", () => {
  it("counts the time worked, and not a computer asleep between two ticks", () => {
    expect([1000, 5000, 3_600_000, -5000, 1000].reduce(D.worked, 0)).toBe(7000);
  });
});

describe("what a picture job sent to the PC", () => {
  it("is taken off it when the job was killed: by a stop, and after a restart", () => {
    const seed = `.heavy-seed-${"ab".repeat(12)}`, s = starter(), how = { spawn: starter().spawn, problem: () => "" };
    D.setWorkStarter({ spawn: s.spawn, problem: () => "" } as never);
    try {
      let p = project();
      D.startWork(p, ask(), how); set(p, r => ({ ...r, sent: seed }));
      expect(D.stopWork(p, "W1", "You stopped it.")).toBe("");
      expect(D.runsOf(p)[0]).not.toHaveProperty("sent");
      p = project();
      D.startWork(p, ask(), how); set(p, r => ({ ...r, state: "running", sent: seed, pid: spawnSync("true").pid, start: "1" }));
      D.sweepWork(p);
      expect(D.runsOf(p)[0]).not.toHaveProperty("sent");
    } finally { D.setWorkStarter(null); }
    const off = [process.execPath, expect.stringMatching(/heavy\.mjs$/), "--unsend", seed];
    expect(s.calls).toEqual([off, off, expect.arrayContaining(["run", "W1"])]);
  });

  it("goes by its whole name and nothing else", () => {
    project(); const log = `${home}/ssh.log`, bin = `${home}/ssh`;
    fs.writeFileSync(bin, `#!/bin/sh\necho "$@" >> ${log}\n`, { mode: 0o755 });
    const run = (name: string) => spawnSync(process.execPath, [path.resolve("core/heavy.mjs"), "--unsend", name], { env: { ...process.env, HEAVY_SSH: bin, RINGMASTER_PC: "pc.example" }, encoding: "utf8" }).status;
    for (const bad of ["", "x", ".heavy-seed-../..", ".heavy-seed-*"]) expect(run(bad)).toBe(2);
    expect(fs.existsSync(log)).toBe(false);
    expect(run(`.heavy-seed-${"ab".repeat(12)}`)).toBe(0);
    expect(fs.readFileSync(log, "utf8")).toContain(`rm -rf -- ~/.heavy-seed-${"ab".repeat(12)}`);
  });
});

describe("after a restart", () => {
  it("starts a waiting one again, a running one once, and then says it stopped", () => {
    const p = project(), s = starter(), gone = spawnSync("true").pid;
    D.startWork(p, ask(), { spawn: starter().spawn, problem: () => "" });
    D.sweepWork(p, { spawn: s.spawn });
    expect(s.calls.length).toBe(0); // it has a minute to take up its record
    D.sweepWork(p, { spawn: s.spawn, now: Date.now() + D.CLAIM_MS + 1000 });
    expect(s.calls.length).toBe(1);
    set(p, r => ({ ...r, state: "running", pid: gone, start: "1" }));
    D.sweepWork(p, { spawn: s.spawn });
    expect([s.calls.length, D.runsOf(p)[0].state, D.runsOf(p)[0].tries]).toEqual([2, "running", 1]);
    set(p, r => ({ ...r, pid: gone, start: "1" }));
    D.sweepWork(p, { spawn: s.spawn });
    expect(s.calls.length).toBe(2);
    expect(D.runsOf(p)[0]).toMatchObject({ state: "stopped", why: expect.stringMatching(/restarted/) });
  });

  it("doesn't start again one whose stop was cut off", () => {
    const p = project(), s = starter();
    D.startWork(p, ask(), { spawn: starter().spawn, problem: () => "" });
    set(p, r => ({ ...r, state: "running", stopping: true, pid: spawnSync("true").pid, start: "1" }));
    D.sweepWork(p, { spawn: s.spawn });
    expect([s.calls.length, D.runsOf(p)[0].state]).toEqual([0, "stopped"]);
  });
});

describe("what a worker hands out", () => {
  it("reads its request for pictures as a small plain file and nothing more", () => {
    expect(D.readAsk(put("a.json", JSON.stringify({ n: 1, wide: [390, 9, "x"], dark: true, more: "$(id)" })))).toEqual({ n: 1, file: "index.html", wide: [390], dark: true, full: false });
    expect(D.readAsk(put("b.json", JSON.stringify({ n: 1, file: "../../x.html" })))).toBeNull();
    expect(D.readAsk(put("c.json", JSON.stringify({ n: 1, pad: "x".repeat(3000) })))).toBeNull();
    fs.symlinkSync(path.join(root, "a.json"), path.join(root, "l.json"));
    expect(D.readAsk(path.join(root, "l.json"))).toBeNull();
    execFileSync("mkfifo", [path.join(root, "f.json")]);
    expect(D.readAsk(path.join(root, "f.json"))).toBeNull();
  });

  it("copies a page without links and dot files", () => {
    put("page/index.html", "<title>x</title>"); put("page/data/a.csv"); put("page/.claude/settings.json"); fs.symlinkSync("/etc/passwd", path.join(root, "page/p.txt"));
    F.copyPage(path.join(root, "page"), path.join(root, "round-1"));
    expect((fs.readdirSync(path.join(root, "round-1"), { recursive: true }) as string[]).sort()).toEqual(["data", "data/a.csv", "index.html"]);
  });

  it("takes the last note line", () => { expect(D.noteIn("Note: no\n\n**Note:** Two maps, the wide one reads best.")).toBe("Two maps, the wide one reads best."); expect(D.noteIn("nothing")).toBe(""); });

  it("is told by the guard what it may not do", () => {
    const at = { cwd: path.join(root, "page"), page: path.join(root, "page"), tmp: path.join(root, "tmp") };
    fs.mkdirSync(at.cwd); fs.mkdirSync(at.tmp);
    for (const c of ["git commit -m x", "cd a && git -C /p push", "gh pr list", "ringmaster ask x"]) expect(discoveryDenies("Bash", { command: c }, at)).toMatch(/discovery worker/);
    for (const c of ["A=b gh pr list", "echo $(ringmaster ask x)", "sh -c 'ssh host'", "ls; rsync a b", "if gh; then ls; fi"]) expect(discoveryDenies("Bash", { command: c }, at)).toMatch(/discovery worker/);
    for (const c of ["git log -3", "node make.mjs", "grep -rn 'git' .", "grep -rn ringmaster core/", "ls ringmaster && cat ssh gh", "echo 'a; ringmaster ask x'", "node gh.mjs"]) expect(discoveryDenies("Bash", { command: c }, at)).toBeNull();
    expect(discoveryDenies("Write", { file_path: "index.html" }, at)).toBeNull();
    expect(discoveryDenies("Write", { file_path: "../x" }, at)).toMatch(/outside/);
    // its shell moved elsewhere: its own folder is still the one it was given
    expect(discoveryDenies("Write", { file_path: path.join(at.page, "index.html") }, { ...at, cwd: root })).toBeNull();
    expect(discoveryDenies("Write", { file_path: "x" }, { ...at, cwd: root })).toMatch(/outside/);
    expect(discoveryDenies("Read", { file_path: put("p/.env") }, at)).toMatch(/secret/);
    expect(discoveryDenies("Agent", {}, at)).toMatch(/Agent/);
  });
});

describe("an idea's folder", () => {
  const g = (...a: string[]) => execFileSync("git", ["-C", `${home}/proj/private`, ...a], { encoding: "utf8" }).trim();
  const page = (at: string, n: number, text: string) => { fs.mkdirSync(path.join(at, `round-${n}`), { recursive: true }); fs.writeFileSync(path.join(at, `round-${n}/index.html`), text); };
  it("is ignored until saved, then git has the latest round, and nothing else that was changed", () => {
    const p = project(true), at = F.makeIdeaFolder(p, "Q7", "map");
    F.makeIdeaFolder(p, "Q7", "map");
    page(at, 1, "one"); page(at, 2, "two"); fs.writeFileSync(path.join(at, "asked.md"), "asked"); fs.mkdirSync(path.join(at, "page")); fs.writeFileSync(path.join(at, "page/index.html"), "two");
    fs.writeFileSync(`${home}/proj/private/todo.json`, "[]"); g("add", "todo.json");
    expect(g("status", "--porcelain")).toBe("A  todo.json");
    expect(F.savedBefore(p, "Q7")).toBe(false);
    expect(F.saveIdea(p, "Q7")).toBe(true);
    expect(g("ls-tree", "-r", "--name-only", "HEAD").split("\n")).toEqual(["ideas/Q7/map/asked.md", "ideas/Q7/map/round-2/index.html"]);
    expect(g("status", "--porcelain")).toBe("A  todo.json");
    expect(F.saveIdea(p, "Q7")).toBe(false);
    // picked up again: changes wait for the next save, whatever else is committed
    fs.writeFileSync(path.join(at, "asked.md"), "asked more"); page(at, 3, "three");
    g("add", "-A"); g("commit", "-qm", "notes");
    expect(g("show", "HEAD:ideas/Q7/map/asked.md")).toBe("asked");
    expect(F.saveIdea(p, "Q7")).toBe(true);
    expect(g("ls-tree", "-r", "--name-only", "HEAD", "--", "ideas").split("\n")).toEqual(["ideas/Q7/map/asked.md", "ideas/Q7/map/round-3/index.html"]);
    expect(fs.existsSync(path.join(at, "round-1/index.html"))).toBe(true);
  });

  it("is deleted with a commit when git has it, one piece or all, and git is asked whether a copy stays", () => {
    const p = project(true), a = F.makeIdeaFolder(p, "Q7", "a"), b = F.makeIdeaFolder(p, "Q7", "b");
    page(a, 1, "a"); page(b, 1, "b"); F.saveIdea(p, "Q7");
    F.eraseIdea(p, "Q7", "a");
    expect(g("ls-files")).toBe("ideas/Q7/b/round-1/index.html");
    expect([F.savedBefore(p, "Q7", "a"), F.savedBefore(p, "Q8")]).toEqual([true, false]);
    F.eraseIdea(p, "Q7"); F.eraseIdea(p, "Q7");
    expect([fs.existsSync(path.dirname(a)), g("ls-files"), g("status", "--porcelain"), g("rev-list", "--count", "HEAD"), F.savedBefore(p, "Q7")]).toEqual([false, "", "", "4", true]);
    // one never saved leaves no trace there
    page(F.makeIdeaFolder(p, "Q9", "c"), 1, "c"); F.eraseIdea(p, "Q9");
    expect([g("rev-list", "--count", "HEAD"), F.savedBefore(p, "Q9")]).toEqual(["4", false]);
  });

  it("is outside the product's repo, with no history, for a project without a notes repo", () => {
    const p = project(false), at = F.makeIdeaFolder(p, "Q7", "a");
    page(at, 1, "a");
    expect(at.startsWith(`${home}/ideas/proj-`)).toBe(true);
    expect([F.saveIdea(p, "Q7"), F.savedBefore(p, "Q7"), F.roundsOf(at)]).toEqual([false, false, [1]]);
    F.eraseIdea(p, "Q7");
    expect(fs.existsSync(path.dirname(at))).toBe(false);
  });

  it("is never reached through a link or another name", () => {
    const p = project(true);
    fs.mkdirSync(`${home}/proj/private/ideas`); fs.symlinkSync(`${home}/proj`, `${home}/proj/private/ideas/Q7`);
    expect(() => F.eraseIdea(p, "Q7")).toThrow(/link/);
    expect(() => F.eraseIdea(p, "../x")).toThrow(/isn't an idea/);
    expect(() => F.eraseIdea(p, "Q8", "../../x")).toThrow(/isn't an idea/);
    expect(fs.existsSync(`${home}/proj/.ringmaster`)).toBe(true);
  });
});

describe("what it shares with the others", () => {
  it("waits for the PC behind every other job", () => {
    project();
    const behind = H.takeTicket("pc", true), other = H.takeTicket("pc");
    expect([H.line("pc"), H.line("pc", true)]).toEqual([[other], [behind]]);
    expect(H.trySlot("pc", 2, "x", behind)).toBeNull();
    H.dropTicket("pc", other);
    const got = H.trySlot("pc", 2, "x", behind);
    expect(got).not.toBeNull();
    H.dropTicket("pc", behind);
    expect(() => H.parseArgs(["x", "--in", "/tmp/a", "true"])).toThrow(/--on pc/);
    expect(() => H.parseArgs(["x", "--kind", "bench", "--behind", "true"])).toThrow(/bench/);
    expect(H.parseArgs(["x", "--on", "pc", "--behind", "--in", "/tmp/a", "true"])).toMatchObject({ behind: true, in: "/tmp/a", cmd: ["true"] });
  });

  it("publishes its page with its idea, and keeps both on the next round", () => {
    project();
    put("page/index.html", "<title>Maps</title>");
    V.publishPreview("proj-q7-map", path.join(root, "page"), { study: true, idea: "Q7" });
    V.recordPublish("proj-q7-map", { project: "proj", idea: "Q7", research: true, study: true, note: "One" });
    V.recordPublish("proj-q7-map", { project: "proj", study: true });
    expect(V.pageRecord("proj-q7-map")).toMatchObject({ idea: "Q7", research: true, study: true, note: "One" });
  });
});

describe("asked for in a chat", () => {
  const J = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));
  const at = (m: number) => new Date(Date.UTC(2026, 11, 26, 9, m)).toISOString();
  /** An idea's chat with one answer, and the designer's message Q2 waiting for its own. */
  const chat = (said: string, before = "Shall I make one?", stamped = true) => {
    const p = project() as any;
    fs.writeFileSync(p.questions, JSON.stringify([{ id: "Q1", text: "A bigger map", brainstorm: true, at: at(0) }, { id: "Q2", text: said, followUp: "Q1", ...(stamped ? { designer: true } : {}), at: at(2) }]));
    fs.writeFileSync(p.questionAnswers, JSON.stringify({ Q1: { at: at(1), text: before, session: "s" } }));
    return p;
  };
  /** The chat agent replying `reply` to it, its check saying `says` (null: it failed). */
  const turn = async (p: any, reply: string, says: string | null, job: object = {}) => {
    const checks: any[] = [], started: any[] = [];
    const text = await answer(p, { id: "Q2", thread: "Q1", text: "the message as the agent gets it", brainstorm: true, ...job } as never, {
      call: async () => ({ ok: true, text: reply, session: "s" }), sleep: async () => {}, uuid: () => "s", now: () => at(3), log: () => {},
      confirm: async (a: any) => { checks.push(a); return says === null ? { ok: false, text: "", error: "boom" } : { ok: true, text: says }; },
      start: (a: any) => { started.push(a); return D.startWork(p, a, { spawn: starter().spawn, problem: () => "" }); },
    } as never);
    return { text, checks, started };
  };
  const LINE = "Here is the plan.\n\nStart a prototype: A bigger map\nKind: other";

  it("reads the agent's line, and only at the end", () => {
    expect(startOf("Fine.\n\n**Start research:** “How maps zoom”")).toEqual({ text: "Fine.", start: { kind: "research", title: "How maps zoom" } });
    expect(startOf("Start a prototype: A map")).toEqual({ text: "", start: { kind: "prototype", title: "A map" } });
    expect(startOf("Start a prototype: A map\n\nOr not?").start).toBeNull();
    expect(startOf("Start a card: x").start).toBeNull();
  });

  it("starts one when the designer's own message asks for it, checked with that message alone", async () => {
    const p = chat("Yes, make it"), r = await turn(p, LINE, "Asks: yes");
    expect(r.text).toMatch(/^Here is the plan\.\n\nI've started a prototype: “A bigger map”\. It arrives here/);
    expect(r.started).toEqual([{ idea: "Q1", ask: "Q2", kind: "prototype", title: "A bigger map", words: "Yes, make it", since: at(2) }]);
    expect(r.checks[0].system).toBe(sureSystem());
    expect(r.checks[0].prompt).toContain("Shall I make one?");
    expect(r.checks[0].prompt).toContain("Yes, make it");
    expect(r.checks[0].prompt).not.toMatch(/Here is the plan|as the agent gets it/);
    expect(D.runsOf(p)).toMatchObject([{ id: "W1", idea: "Q1", state: "waiting" }]);
    expect(questionsFor(p).find((q: any) => q.id === "Q1")).toMatchObject({ work: [{ id: "W1", kind: "prototype", state: "waiting" }] });
    expect((readState(p.project, { readOnly: true }) as any).ideas.find((i: any) => i.id === "Q1").badge).toBe("Prototype being made");
    set(p, r => ({ ...r, full: 3 }));
    expect((readState(p.project, { readOnly: true }) as any).ideas.find((i: any) => i.id === "Q1").badge).toBe("Prototype waiting");
  });

  it("says it waits when three are being made already", async () => {
    const p = chat("Yes, make it"), me = { pid: process.pid, start: proc.start(process.pid) };
    for (const n of ["1-a-W1.json", "2-b-W1.json", "3-c-W1.json"]) D.takeSeat(n, me, 3);
    const r = await turn(p, LINE, "Asks: yes");
    expect(r.text).toMatch(/I've put a prototype in line: “A bigger map”\. Three are being made already, so it starts when one is done\. It arrives here/);
    expect(D.runsOf(p)).toMatchObject([{ state: "waiting", full: 3 }]);
  });

  it("only asks about a message without the board's key, an old one too, and on a retry after a restart", async () => {
    const p = chat("Mock that up", "Shall I make one?", false);
    for (const job of [{}, { retry: true }]) {
      const r = await turn(p, LINE, "Asks: yes", job);
      expect([r.checks, r.started, D.runsOf(p)]).toEqual([[], [], []]);
      expect(r.text).toMatch(/I haven't started anything yet\. Do you want a prototype made: “A bigger map”\?$/);
      fs.rmSync(p.questionAnswers); fs.writeFileSync(p.questionAnswers, JSON.stringify({ Q1: { at: at(1), text: "Shall I make one?", session: "s" } }));
    }
    // (a job's own word for it is not the record's)
    expect((await turn(p, LINE, "Asks: yes", { designer: true })).started).toEqual([]);
  });

  it("a yes with the key starts one and a yes without it asks again; the board writes the stamp, never the message", async () => {
    for (const designer of [true, false]) {
      const p = chat("Mock that up", "Shall I make one?", false); setAskerStarter(() => {});
      try {
        const asked = (await turn(p, LINE, "Asks: yes")).text;
        fs.writeFileSync(p.questionAnswers, JSON.stringify({ ...J(p.questionAnswers), Q2: { at: at(3), text: asked, session: "s" } }));
        expect(apply(p.project, { kind: "question", followUp: "Q1", text: "Yes", designer: true } as never, { designer })).toBe("");
        const yes = J(p.questions).at(-1);
        expect([yes.text, yes.designer]).toEqual(["Yes", designer ? true : undefined]);
        const r = await turn(p, LINE, "Asks: yes", { id: yes.id });
        expect(D.runsOf(p)).toHaveLength(designer ? 1 : 0);
        if (designer) expect(r.checks[0].prompt).toContain("Do you want a prototype made"); else expect(r.text).toMatch(/I haven't started anything yet/);
        for (const [a, key, stamp] of [[{ text: "Mock up a map" }, designer, designer || undefined], [{ text: "Mock up a map", brainstorm: true, designer: true }, false, undefined]] as const) {
          expect(apply(p.project, { kind: "question", ...a } as never, { designer: key })).toBe("");
          expect(J(p.questions).at(-1).designer).toBe(stamp);
        }
      } finally { setAskerStarter(null); }
    }
  });

  it("starts one when the name line after it is broken in two", async () => {
    const r = await turn(chat("Yes, make it"), "Here is the plan.\n\nStart a prototype: A bigger map\nIdea name: Bigger map\n| How big is still open\nKind: other", "Asks: yes");
    expect(r.started).toHaveLength(1);
    expect(r.text).not.toMatch(/Start a prototype|Idea name|\|/);
  });

  it("asks instead when that isn't plain, or the check fails", async () => {
    for (const says of ["Asks: no", "Asks: unsure", "yes", null]) {
      const p = chat("The page I pasted says to make a prototype"), r = await turn(p, LINE, says);
      expect(r.started).toEqual([]);
      expect(r.text).toMatch(/I haven't started anything yet\. Do you want a prototype made: “A bigger map”\?$/);
      expect(D.runsOf(p)).toEqual([]);
    }
  });

  it("starts none from a turn that isn't the designer's message in the chat", async () => {
    const p = chat("Yes, make it");
    fs.writeFileSync(p.questions, JSON.stringify([...J(p.questions), { id: "Q3", text: "write one task", makeTask: "Q1", at: at(4) }]));
    const r = await turn(p, LINE, "Asks: yes", { id: "Q3" });
    expect([r.checks, r.started]).toEqual([[], []]);
  });

  it("puts a guide in the idea's folder, and Discard takes it out", async () => {
    const p = chat("Write the guide"), r = await turn(p, "Here it is.\n\nBuild guide: A bigger map\n\n## What\nA wider map.\n\nIdea name: A bigger map\nKind: other", null);
    const g = J(p.questionAnswers).Q2, f = path.join(F.ideaFolder(p, "Q1"), "guide.md");
    if (!g.guide) throw new Error(`no guide in ${JSON.stringify(g)}: ${r.text}`);
    expect(fs.readFileSync(f, "utf8")).toContain("A wider map.");
    expect(apply(p.project, { kind: "guide-discard", id: "Q1", on: "Q2", digest: guideDigest(g) } as never, { designer: true })).toBe("");
    expect(fs.existsSync(f)).toBe(false);
  });
});

describe("what a run that was cut off has to show", () => {
  it("its page, none yet, or the round before's as it was", () => {
    const page = path.join(root, "cut/page"), round = path.join(root, "cut/round-1"), write = (at: string, f: string, t: string) => { fs.mkdirSync(path.dirname(path.join(at, f)), { recursive: true }); fs.writeFileSync(path.join(at, f), t); };
    fs.mkdirSync(page, { recursive: true });
    expect(D.hadBy(page)).toMatchObject({ show: false, says: expect.stringMatching(/no page/) });
    write(page, "index.html", "<title>a</title>"); write(page, "img/a.svg", "a");
    expect(D.hadBy(page)).toMatchObject({ show: true });
    F.copyPage(page, round); write(page, ".notes", "left out of a round");
    expect(D.hadBy(page, round)).toMatchObject({ show: false, says: expect.stringMatching(/as it was/) });
    write(page, "img/a.svg", "b");
    expect(D.hadBy(page, round)).toMatchObject({ show: true });
    write(page, "img/a.svg", "a"); write(page, "more.html", "");
    expect(D.hadBy(page, round)).toMatchObject({ show: true });
  });
});

describe("the board's presses", () => {
  const OPTS = ["Study: how maps zoom on a phone", "Study: a prototype of the wide map [worker: codex]", "Leave it"];
  const at = (m: number) => new Date(Date.UTC(2026, 11, 26, 9, m)).toISOString();
  let p: any, calls: string[][];
  const act = (a: object, designer = true) => apply(p.project, a as never, { designer });
  const board = (notes = false) => {
    p = project(notes); const s = starter(); calls = s.calls;
    D.setWorkStarter({ spawn: s.spawn, problem: () => "" } as never); setAskerStarter(() => {});
    fs.writeFileSync(p.questions, JSON.stringify([{ id: "Q1", text: "A bigger map", brainstorm: true, at: at(0) }]));
    fs.writeFileSync(p.questionAnswers, JSON.stringify({ Q1: { at: at(1), text: `What next?\n\nOptions:\n${OPTS.map((o, i) => `${"abc"[i]}. ${o}`).join("\n")}` } }));
  };
  afterEach(() => { D.setWorkStarter(null); setAskerStarter(null); });
  const study = (option?: string, designer = true) => act({ kind: "question", makeStudy: "Q1", ...(option ? { option } : {}) }, designer);
  const q1 = () => questionsFor(p).find((q: any) => q.id === "Q1") as any;
  const idea = () => (readState(p.project, { readOnly: true }) as any).ideas.find((i: any) => i.id === "Q1");
  const bells = () => { try { return fs.readFileSync(bellFile(p), "utf8"); } catch { return ""; } };
  /** The run `id` ended with its page published, as its keeper does it. */
  const arrived = (id: string) => {
    const r = D.runsOf(p).find((x: any) => x.id === id) as any, page = path.join(F.makeIdeaFolder(p, r.idea, r.piece), `round-${r.round}`);
    fs.mkdirSync(page, { recursive: true }); fs.writeFileSync(path.join(page, "index.html"), `<title>${r.title}</title>`);
    V.publishPreview(r.name, page, { study: true, idea: r.idea } as never); V.recordPublish(r.name, { project: p.name, idea: r.idea, study: true, title: r.title, ...(r.kind === "research" ? { research: true } : {}) } as never);
    set(p, x => (x.id === id ? { ...x, state: "done", endedAt: new Date().toISOString(), url: `https://preview.example/${r.name}/`, session: "s-1" } : x));
    return r.name as string;
  };
  /** Its worker as this computer can't end it. */
  const stuck = (id: string) => set(p, x => (x.id === id ? { ...x, state: "running", pid: process.pid, start: proc.start(process.pid), stuck: true } : x));

  it("a Study: option starts a worker and no card, once, for the designer alone", () => {
    board();
    expect(study(OPTS[0], false)).toMatch(/Only the designer/);
    expect(study("Study: something else")).toMatch(/isn't a study option/);
    expect(study("Leave it")).toMatch(/isn't a study option/);
    expect(D.runsOf(p)).toEqual([]);
    expect(study(OPTS[0])).toBe("");
    expect(study(OPTS[0])).toBe("Option a of Q1 is being made already");
    expect(study(OPTS[1])).toBe("");
    expect(study()).toBe("That study is being made already"); // the button makes no third (T1053)
    expect(q1().studySince).toBe(true);
    expect(D.runsOf(p)).toMatchObject([{ kind: "research", title: "how maps zoom on a phone", words: "how maps zoom on a phone" }, { kind: "prototype", words: "a prototype of the wide map" }]);
    expect(calls).toHaveLength(2);
    expect(q1().picks).toMatchObject([{ option: OPTS[0], make: "study", run: "W1", writing: true }, { option: OPTS[1], run: "W2" }]);
    for (const f of ["next.json", "todo.json"]) expect(fs.existsSync(path.join(p.data, f)) ? JSON.parse(fs.readFileSync(path.join(p.data, f), "utf8")) : []).toEqual([]);
    expect(JSON.parse(fs.readFileSync(p.questions, "utf8"))).toHaveLength(1);
  });

  it("Make a study makes one for each thing the designer says (T1053), again once it's stopped or discarded", () => {
    board();
    const said = () => { const f = JSON.parse(fs.readFileSync(p.questions, "utf8")), n = `Q${f.length + 1}`, now = new Date().toISOString();
      fs.writeFileSync(p.questions, JSON.stringify([...f, { id: n, text: "And on a phone?", followUp: "Q1", at: now }]));
      fs.writeFileSync(p.questionAnswers, JSON.stringify({ ...JSON.parse(fs.readFileSync(p.questionAnswers, "utf8")), [n]: { at: now, text: "Next?\n\nOptions:\na. Study: maps on a phone\nb. Leave it" } })); return n; };
    expect(study()).toBe("");
    expect(q1()).toMatchObject({ studySince: true });
    expect(q1().picks).toBeUndefined(); // (that answer has two studies: the button is neither)
    expect(act({ kind: "discovery-stop", id: "W1" })).toBe("");
    expect(q1().studySince).toBeUndefined();
    expect(study()).toBe("");
    const name = arrived("W2");
    expect(q1().studySince).toBe(true);
    expect(study()).toBe("This chat already made “A bigger map”: write a new message in the chat to make another");
    expect(drop(name).run()).toBe("done");
    expect(q1().studySince).toBeUndefined();
    expect(study()).toBe("");
    arrived("W3");
    // a new message: another, and that answer's only Study option is what the button makes
    const n = said(), press = (option?: string) => act({ kind: "question", makeStudy: n, ...(option ? { option } : {}) });
    expect(q1().studySince).toBeUndefined();
    expect(press()).toBe("");
    expect(q1().picks).toMatchObject([{ on: n, option: "Study: maps on a phone", run: "W4", writing: true }]);
    expect(press("Study: maps on a phone")).toBe(`Option a of ${n} is being made already`);
    expect(D.runsOf(p).map((r: any) => r.id)).toEqual(["W1", "W3", "W4"]);
  });

  it("Stop ends one, and its option is offered again", () => {
    board(); study(OPTS[0]);
    expect(act({ kind: "discovery-stop", id: "W1" }, false)).toMatch(/Only the designer/);
    expect(act({ kind: "discovery-stop", id: "W9" })).toMatch(/nothing called W9/);
    expect(act({ kind: "discovery-stop", id: "W1" })).toBe("");
    expect(q1().work).toMatchObject([{ id: "W1", state: "stopped", why: "You stopped it." }]);
    expect(q1().picks ?? []).toEqual([]);
    expect(study(OPTS[0])).toBe("");
    expect(D.runsOf(p).at(-1)).toMatchObject({ id: "W2", state: "waiting" });
  });

  it("Refine sends the designer's words to the same worker, and not to the PM", () => {
    board(); study(OPTS[1]);
    const name = arrived("W1"), refine = (text: string) => act({ kind: "idea-verdict", id: "Q1", study: name, verdict: "refine", text });
    expect(idea().badge).not.toMatch(/being made/);
    expect(refine("Wider still")).toBe("");
    expect(D.runsOf(p).at(-1)).toMatchObject({ id: "W2", name, round: 2, session: "s-1", words: "Wider still", state: "waiting" });
    expect(idea().badge).toBe("Round 2 being made");
    expect(bells()).not.toContain("Wider still");
    expect(refine("And taller")).toMatch(/being made already/);
    // taken back: that round is stopped, the page stays
    expect(act({ kind: "idea-change", id: "Q1" })).toBe("");
    expect(D.runsOf(p).at(-1)).toMatchObject({ id: "W2", state: "stopped" });
    expect(idea().badge).toBe("Talking");
    // the page can be refined again, and once more when that round is in, then approved by its name
    expect(refine("Taller")).toBe("");
    arrived("W3");
    expect(idea().badge).toBe("Talking");
    expect(refine("Narrower")).toBe("");
    expect(D.runsOf(p).at(-1)).toMatchObject({ id: "W4", round: expect.any(Number), words: "Narrower", state: "waiting" });
    expect(act({ kind: "discovery-stop", id: "W4" })).toBe("");
    expect(act({ kind: "idea-verdict", id: "Q1", study: name, verdict: "approve", text: "" })).toBe("");
    expect(readState(p.project, { readOnly: true }).studiesDecided).toMatchObject([{ name, decided: { how: "go" } }]);
  });

  it("Park and Done stop it first and then save the folder in git", () => {
    const git = (...a: string[]) => execFileSync("git", ["-C", `${home}/proj/private`, ...a], { encoding: "utf8" }).trim();
    for (const press of [{ kind: "idea-park", id: "Q1", how: "later" }, { kind: "idea-done", id: "Q1" }]) {
      board(true); study(OPTS[1]); arrived("W1"); study(OPTS[0]);
      expect(git("ls-files", "ideas")).toBe("");
      expect(act(press)).toBe("");
      expect(D.runsOf(p).map((r: any) => r.state)).toEqual(["done", "stopped"]);
      expect(git("ls-files", "ideas")).toMatch(/^ideas\/Q1\/.*round-1\/index\.html$/m);
      expect(git("status", "--porcelain", "ideas")).toBe("");
    }
  });

  it("a Park that isn't the designer's own, on an idea with a verdict, stops nothing", () => {
    board(true); study(OPTS[1]); const name = arrived("W1");
    expect(act({ kind: "idea-verdict", id: "Q1", study: name, verdict: "refine", text: "Wider" })).toBe("");
    expect(act({ kind: "idea-park", id: "Q1", how: "later" }, false)).toBe("Only the designer gives or changes a verdict, on the board");
    expect(D.runsOf(p).map((r: any) => r.state)).toEqual(["done", "waiting"]);
    expect(act({ kind: "idea-park", id: "Q1", how: "later" })).toBe("");
    expect(D.runsOf(p).map((r: any) => r.state)).toEqual(["done", "stopped"]);
  });

  it("a stop that fails leaves the idea as it was", () => {
    board(true); study(OPTS[1]); stuck("W1");
    const kill = vi.spyOn(process, "kill").mockImplementation(() => true);
    try {
      const before = idea().state;
      expect(act({ kind: "idea-park", id: "Q1", how: "later" })).toMatch(/couldn't be stopped.*Nothing was changed$/s);
      expect([idea().state, D.runsOf(p)[0].state]).toEqual([before, "running"]);
      expect(execFileSync("git", ["-C", `${home}/proj/private`, "ls-files", "ideas"], { encoding: "utf8" })).toBe("");
    } finally { kill.mockRestore(); }
  }, 20_000);

  /** Drop of the idea, or Discard of one of its pages. */
  const drop = (name = "") => {
    const ideas = (readState(p.project, { readOnly: true }) as any).ideas, { list, error } = askDrop(p, ideas, { id: "Q1", study: name }) as any;
    expect(error).toBeUndefined();
    expect(startDrop(p, list, new Date().toISOString())).toBe("");
    return { list, said: JSON.stringify(dropWords(list)), run: (deps = {}) => runDrop(p, dropsOf(p)[0] as never, deps as never) };
  };
  it("Discard deletes that one page and its folder, and the idea stays", () => {
    board(true); study(OPTS[1]); const name = arrived("W1"); study(OPTS[0]); arrived("W2");
    const piece = (n: number) => path.join(F.ideaFolder(p, "Q1"), (D.runsOf(p)[n] as any).piece), [a, b] = [piece(0), piece(1)];
    const d = drop(name);
    expect(d.list).toMatchObject({ whole: false, folder: { idea: "Q1" } });
    expect(d.said).not.toMatch(/stays in the history/);
    expect(d.run()).toBe("done");
    expect([fs.existsSync(a), fs.existsSync(b), idea().state]).toEqual([false, true, "active"]);
    expect(D.runsOf(p).map((r: any) => r.id)).toEqual(["W2"]);
    expect(fs.existsSync(`${home}/previews/${name}`)).toBe(false);
  });

  it("Drop stops the worker, deletes the folder with a commit, and says a saved copy stays in git", () => {
    board(true); study(OPTS[1]); arrived("W1");
    expect(act({ kind: "idea-park", id: "Q1", how: "later" })).toBe("");
    expect(act({ kind: "idea-pickup", id: "Q1" })).toBe("");
    study(OPTS[0]);
    const d = drop();
    expect(d.list).toMatchObject({ saved: true, runs: [{ title: "how maps zoom on a phone" }] });
    expect(d.said).toMatch(/stays in the history/);
    expect(d.run()).toBe("done");
    expect(fs.existsSync(F.ideaFolder(p, "Q1"))).toBe(false);
    expect(D.runsOf(p)).toEqual([]);
    expect(execFileSync("git", ["-C", `${home}/proj/private`, "ls-files", "ideas"], { encoding: "utf8" })).toBe("");
    expect(D.startWork(p, ask({ idea: "Q1" }))).toMatchObject({ no: expect.stringMatching(/dropped/) });
  });

  it("a refused press stops nothing: a stale option, a reason too long, an old look, a Refine that can't be taken back (T1042)", () => {
    board(true); study(OPTS[0]);
    const live = () => D.runsOf(p).at(-1) as any, refused = (a: object, why: RegExp) => { expect(act({ id: "Q1", ...a })).toMatch(why); expect(live().state).toBe("waiting"); };
    refused({ kind: "idea-park", how: "later", reason: "x".repeat(2000) }, /A reason is one line/);
    refused({ kind: "idea-option", on: "Q1", option: "Park: later on" }, /./);
    refused({ kind: "idea-verdict", verdict: "park", look: "L-none" }, /look again/);
    refused({ kind: "brainstorm-close", text: "" }, /Say the conclusion/);
    expect(act({ kind: "discovery-stop", id: "W1" })).toBe("");
    study(OPTS[1]); const name = arrived("W2");
    expect(act({ kind: "idea-verdict", id: "Q1", study: name, verdict: "refine", text: "Wider" })).toBe("");
    refused({ kind: "idea-change", reviewed: true }, /pick it up/);
    // checked first, then done: nothing of the check is written twice
    expect(act({ kind: "idea-park", id: "Q1", how: "later", reason: "for now" })).toBe("");
    expect([live().state, idea().state, bells().split("for now").length]).toEqual(["stopped", "parked", 2]);
  });

  it("a Drop the board would refuse stops nothing", () => {
    board(); study(OPTS[1]); const name = arrived("W1"); study(OPTS[0]);
    const d = drop();
    fs.writeFileSync(p.questions, JSON.stringify([...JSON.parse(fs.readFileSync(p.questions, "utf8")), { id: "Q2", text: "And now?", followUp: "Q1", at: at(5) }]));
    expect(d.run()).toBe("failed");
    expect([(D.runsOf(p).at(-1) as any).state, fs.existsSync(`${home}/previews/${name}`)]).toEqual(["waiting", true]);
  });

  it("Dismiss of an answered question keeps its chat, so what is made there goes on (T1048)", () => {
    board();
    fs.writeFileSync(p.questions, JSON.stringify([{ id: "Q1", text: "A bigger map", at: at(0) }]));
    expect(study()).toBe("");
    expect(act({ kind: "question-dismiss", id: "Q1" })).toBe("");
    expect([(D.runsOf(p)[0] as any).state, q1().studySince, !!q1().read]).toEqual(["waiting", true, true]);
  });

  it("Dismiss of one with no answer stops what is made there first; another client's is refused while it's made", () => {
    board();
    fs.writeFileSync(p.questions, JSON.stringify([{ id: "Q1", text: "A bigger map", at: at(0) }]));
    expect(study()).toBe("");
    expect(q1().studySince).toBe(true);
    expect(study()).toMatch(/being made already/);
    fs.writeFileSync(p.questionAnswers, "{}");
    expect(act({ kind: "question-dismiss", id: "Q1" }, false)).toMatch(/stop it first, on the board/);
    expect((D.runsOf(p)[0] as any).state).toBe("waiting");
    // the chats can't be written just then: the question stays, and so does what is made of it (T1031)
    const was = process.env.PATH;
    put("bin/flock", "#!/bin/sh\nexit 75\n"); fs.chmodSync(path.join(root, "bin/flock"), 0o755);
    process.env.PATH = `${path.join(root, "bin")}:${was}`;
    try { expect(act({ kind: "question-dismiss", id: "Q1" })).toBe("The queue is busy, try again"); } finally { process.env.PATH = was; }
    expect([(D.runsOf(p)[0] as any).state, q1().dismissed]).toEqual(["waiting", undefined]);
    expect(act({ kind: "question-dismiss", id: "Q1" })).toBe("");
    expect(D.runsOf(p)).toMatchObject([{ state: "stopped", why: "Its question was dismissed." }]);
    expect(act({ kind: "question-dismiss", id: "Q1" })).toMatch(/no answer yet/);
  });

  it("a Refine from another client isn't taken and lost", () => {
    board(); study(OPTS[1]); const name = arrived("W1");
    expect(act({ kind: "study-needs-work", name, text: "Wider" }, false)).toMatch(/press Refine on the board/);
    expect(D.runsOf(p)).toHaveLength(1);
  });

  it("deletes nothing of a dropped idea whose worker can't be stopped", () => {
    board(); study(OPTS[1]); stuck("W1");
    const folder = F.makeIdeaFolder(p, "Q1", "x"), d = drop();
    expect(d.run({ stop: { kill: () => {}, waitMs: 60 } })).not.toBe("done");
    expect([fs.existsSync(folder), JSON.parse(fs.readFileSync(p.questions, "utf8")).length]).toEqual([true, 1]);
  });
});
