// T989: removing a computer that was added. No job starts there from the moment Remove is pressed, what runs there is stopped,
// and it is gone only once that computer itself refuses studio's key, twice. SSH and Tailscale are stand-ins throughout.
import { spawn, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { approve, approved, leaving, letGo, mayRun, noteLeaving } from "../core/join/approved.mjs";
import { loginFor } from "../core/join/computer.mjs";
import { refusal } from "../core/join/jobs.mjs";
import { clear, readTry, removals, tryIn } from "../core/join/removal.mjs";
import { jobs, stopJobsOn } from "../core/heavy.mjs";
import { pressKeys } from "../core/press-sign.mjs";
import { heavyE2E } from "./helpers/heavy-e2e";
import { keyFile, passkey } from "./helpers/passkey";

const ROOT = path.resolve(__dirname, ".."), HOST = "studio.example-tail.ts.net";
const KEY = `ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI${"A".repeat(43)}`;
const WHO = { node: "nWorkshop1", host: "workshop.example-tail.ts.net", name: "workshop", address: "100.64.0.9", system: "Linux", account: "sam@example.test" };
const ATTIC = { ...WHO, node: "nWorkshop12", host: "attic.example-tail.ts.net", name: "attic", address: "100.64.0.10" };
const NO = "rm-shop-1a2b3c@100.64.0.9: Permission denied (publickey).\n";
/** What ssh says when the server turns down the key at `file`: this home's one for jobs. */
const denied = (file = at(".ssh/ringmaster_jobs")) => `debug1: Offering public key: ${file} ED25519 SHA256:x explicit\n${NO}`;
const CLOSED = "ssh: connect to host 100.64.0.9 port 2222: Connection refused\n";

let dir: string;
const key = passkey("ES256", `https://${HOST}`);
const at = (f: string) => path.join(dir, f);
const put = (f: string, v: unknown, mode = 0o644) => { fs.mkdirSync(path.dirname(at(f)), { recursive: true }); fs.writeFileSync(at(f), typeof v === "string" ? v : JSON.stringify(v), { mode }); };
const get = (f: string) => { try { return JSON.parse(fs.readFileSync(at(f), "utf8")); } catch { return null; } };
const keys = () => pressKeys(keyFile(dir, { keys: [key.entry] }));
const yes = (who = WHO, id = "A".repeat(22), into = at("c"), projects = [{ name: "shop", root: at("shop") }]) => {
  const o = { request: { id, who, key: KEY, code: "K7Q4MX" }, projects, keys: keys(), origin: `https://${HOST}`, dir: into } as any;
  expect(approve({ ...o, signed: key.sign((approve(o) as any).sign.payload) })).toEqual({ ok: true });
};
const names = (into = at("c")) => approved(keys(), into).map((c: any) => c.name);

beforeEach(() => { dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "t989-"))); fs.mkdirSync(at("shop")); put(".ssh/ringmaster_jobs", "a key", 0o600); vi.spyOn(console, "error").mockImplementation(() => {}); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); fs.rmSync(dir, { recursive: true, force: true }); });

describe("letting go of a computer", () => {
  it("ends its approval at once, and no other computer's", () => {
    yes(); yes(ATTIC);
    expect(letGo(WHO.node, { dir: at("c"), now: 1000 })).toEqual({ at: new Date(1000).toISOString(), name: "workshop", system: "Linux", address: WHO.address, logins: [loginFor({ name: "shop", root: at("shop") })], projects: ["shop"] });
    expect(names()).toEqual(["attic"]);
    expect([mayRun(WHO.node, at("shop"), keys(), at("c")), mayRun(ATTIC.node, at("shop"), keys(), at("c"))]).toEqual([false, true]);
    expect(fs.statSync(at("c/removing.json")).mode & 0o777).toBe(0o600);
  });

  it("isn't undone by the old signature put back in the file", () => {
    yes();
    const was = fs.readFileSync(at("c/approved.json"), "utf8");
    letGo(WHO.node, { dir: at("c") });
    fs.writeFileSync(at("c/approved.json"), was);
    expect(names()).toEqual([]);
    expect(mayRun(WHO.node, at("shop"), keys(), at("c"))).toBe(false);
  });

  it("keeps the first press's time, and knows no computer that isn't there", () => {
    yes();
    letGo(WHO.node, { dir: at("c"), now: 1000 });
    expect(letGo(WHO.node, { dir: at("c"), now: 9000 })!.at).toBe(new Date(1000).toISOString());
    expect(letGo("nOther", { dir: at("c") })).toBe(null);
    expect(letGo("../x", { dir: at("c") })).toBe(null);
  });

  it("works for one whose signature no longer checks out", () => {
    yes();
    const [c] = get("c/approved.json");
    put("c/approved.json", [{ ...c, signed: { ...c.signed, signature: "AAAA" } }]);
    expect(letGo(WHO.node, { dir: at("c") })).toMatchObject({ name: "workshop", address: WHO.address });
    expect(names()).toEqual([]);
  });

  it("tries the logins as they were made, also when a project has moved since", () => {
    yes();
    const login = loginFor({ name: "shop", root: at("shop") });
    fs.renameSync(at("shop"), at("moved")); fs.symlinkSync(at("moved"), at("shop"));
    expect(loginFor({ name: "shop", root: at("shop") })).not.toBe(login);
    expect(letGo(WHO.node, { dir: at("c") })!.logins).toEqual([login]);
  });

  it("ends when the designer's key approves it again", () => {
    yes(); letGo(WHO.node, { dir: at("c"), now: 1000 }); yes(WHO, "B".repeat(22));
    expect([names(), leaving(at("c"))]).toEqual([["workshop"], {}]);
    // a try that was under way then changes nothing
    expect([noteLeaving(WHO.node, new Date(1000).toISOString(), { last: {} }, at("c")), clear(WHO.node, new Date(1000).toISOString(), at("c"))]).toEqual([false, false]);
    expect(names()).toEqual(["workshop"]);
  });

  it("refuses a job, before its check and after it", () => {
    yes();
    put("c/settings.json", { [WHO.node]: { kinds: { suite: 1, build: 1, capture: 1 } } });
    const computer = approved(keys(), at("c"))[0], project = { name: "shop", root: at("shop") }, look = vi.fn(() => { letGo(WHO.node, { dir: at("c") }); return { state: "ok", why: "" }; });
    const ask = () => refusal(computer, { project, kind: "suite", keys: keys(), dir: at("c"), look } as any);
    expect([ask(), ask(), look.mock.calls.length]).toEqual(["workshop is being removed", "workshop is being removed", 1]);
  });
});

describe("what a try to get in says", () => {
  beforeEach(() => { vi.stubEnv("HOME", dir); }); // its key for jobs is there

  it("is refused only by a server that was shown studio's key, or by a port nothing listens on", () => {
    expect(readTry({ status: 0 })).toEqual({ state: "in" });
    expect(readTry({ status: 1 })).toEqual({ state: "in" }); // logged in: the command there failed
    expect(readTry({ status: 255, stderr: denied() })).toEqual({ state: "refused", closed: false });
    expect(readTry({ status: 255, stderr: CLOSED })).toEqual({ state: "refused", closed: true });
    for (const stderr of ["", "ssh: connect to host 100.64.0.9 port 2222: Connection timed out\n", "ssh: connect to host 100.64.0.9 port 2222: No route to host\n", "Connection closed by 100.64.0.9 port 2222\n", "kex_exchange_identification: read: Connection reset by peer\n"]) expect(readTry({ status: 255, stderr })).toEqual({ state: "off" });
    expect(readTry({ status: null, stderr: denied().split("\n")[0] })).toEqual({ state: "off" });
  });

  // as OpenSSH 10 says them
  it("isn't a refusal when studio's own key is what failed", () => {
    const file = at(".ssh/ringmaster_jobs"), key = { state: "key" };
    expect(readTry({ status: 255, stderr: denied().replace(NO, `debug1: Server accepts key: ${file} ED25519 SHA256:x explicit\n${NO}`) })).toEqual(key); // a passphrase, or others can read it
    expect(readTry({ status: 255, stderr: `debug1: Trying private key: ${file}\nLoad key "${file}": error in libcrypto\n${NO}` })).toEqual(key);
    for (const other of [at(".ssh/id_ed25519"), `${file}_old`]) expect(readTry({ status: 255, stderr: denied(other) })).toEqual(key);
  });

  describe("asked of the computer", () => {
    const who = { address: WHO.address, logins: ["rm-shop-1a2b3c", "rm-app-4d5e6f"] };
    const node = (id: string) => put("whois", { Node: { StableID: id, Name: `${WHO.host}.`, Addresses: [`${WHO.address}/32`], Hostinfo: { OS: "linux" } } });
    const ask = () => tryIn(WHO.node, who, { ssh: at("ssh"), cfg: { cli: at("tailscale") }, between: 0 } as any);
    const asked = () => fs.readFileSync(at("asked"), "utf8").trim().split("\n");
    /** What ssh says to each login; `true` lets it in. */
    const ssh = (says: Record<string, string>) => put("ssh", `#!/bin/bash\necho "$*" >> ${at("asked")}\ncase "$*" in\n${Object.entries(says).map(([l, s]) => `*" ${l}-"*) ${s === "true" ? "exit 0" : `printf '%s' '${s}' >&2; exit 255`} ;;`).join("\n")}\nesac\n`, 0o755);
    beforeEach(() => { put("tailscale", `#!/bin/sh\ncase "$1" in whois) cat ${at("whois")} ;; ping) [ -e ${at("answers")} ] ;; *) exit 64 ;; esac\n`, 0o755); node(WHO.node); put("answers", ""); });

    it("is refused when every project's login is", async () => {
      ssh({ "rm-shop": denied(), "rm-app": denied() });
      expect(await ask()).toEqual({ state: "refused", closed: false });
      expect(asked()).toHaveLength(2);
      ssh({ "rm-shop": denied(), "rm-app": "true" });
      expect(await ask()).toEqual({ state: "in" });
    });

    it("sends nothing but `true`, with studio's key and none of this person's SSH settings", async () => {
      ssh({ "rm-shop": CLOSED });
      expect(await ask()).toEqual({ state: "refused", closed: true });
      expect(asked()).toHaveLength(1); // no server: nobody can log in
      expect(asked()[0]).toMatch(/^-v -F none -T -i \S+\/\.ssh\/ringmaster_jobs -p 2222 .*UserKnownHostsFile=\/dev\/null .* rm-shop-1a2b3c@100\.64\.0\.9 true$/);
    });

    it("makes no try without studio's key: ssh would show this person's own instead", async () => {
      ssh({ "rm-shop": denied(at(".ssh/id_ed25519")), "rm-app": denied(at(".ssh/id_ed25519")) });
      fs.rmSync(at(".ssh/ringmaster_jobs"));
      expect(await ask()).toEqual({ state: "key" });
      expect(fs.existsSync(at("asked"))).toBe(false);
    });

    it("proves nothing when another computer has the address, or Tailscale can't reach it", async () => {
      ssh({ "rm-shop": CLOSED });
      node("nSomeoneElse"); expect(await ask()).toEqual({ state: "off" });
      node(WHO.node); fs.rmSync(at("answers")); expect(await ask()).toEqual({ state: "off" });
      fs.rmSync(at("whois")); put("answers", ""); expect(await ask()).toEqual({ state: "off" });
    });

    it("proves nothing with no login or address to try", async () => {
      ssh({});
      expect(await tryIn(WHO.node, { address: WHO.address, logins: [] }, {} as any)).toEqual({ state: "off" });
      expect(await tryIn(WHO.node, { address: null, logins: ["rm-x-000000"] } as any, {} as any)).toEqual({ state: "off" });
    });
  });
});

describe("the board's tries", () => {
  let t = 0, says: any[] = [], stops: string[] = [];
  const make = () => removals({ dir: at("c"), attempt: async () => says.shift() ?? { state: "off" }, stopJobs: (id: string) => { stops.push(id); return 0; }, now: () => t } as any);
  const go = async (r: any, s: any) => { says = [s]; r.go(WHO.node); await new Promise((ok) => setTimeout(ok, 5)); t += 60_000; };
  const refused = { state: "refused", closed: true };
  beforeEach(() => {
    t = Date.parse("2026-12-25T12:00:00Z"); stops = [];
    yes(); yes(ATTIC);
    for (const f of ["settings", "trials", "checks"]) put(`c/${f}.json`, { [WHO.node]: { mine: 1 }, [ATTIC.node]: { its: 1 } });
    for (const id of [WHO.node, ATTIC.node, `${WHO.node}.123`]) put(`c/known-${id}`, "x");
    letGo(WHO.node, { dir: at("c") });
  });

  it("take two refusals in a row, then clear what is kept about it and nothing of another's", async () => {
    const r = make();
    await go(r, refused);
    expect(leaving(at("c"))[WHO.node]).toMatchObject({ last: { state: "refused" } });
    expect(r.gone()).toEqual([]);
    await go(r, refused);
    expect(leaving(at("c"))).toEqual({});
    expect(r.gone()).toEqual([{ id: WHO.node, name: "workshop", at: expect.any(String), answers: false }]);
    for (const f of ["settings", "trials", "checks"]) expect(get(`c/${f}.json`)).toEqual({ [ATTIC.node]: { its: 1 } });
    expect(fs.readdirSync(at("c")).filter((f) => f.startsWith("known-"))).toEqual([`known-${ATTIC.node}`]);
    expect(names()).toEqual(["attic"]);
    expect(stops).toEqual([WHO.node, WHO.node]);
    t += 61 * 60_000; expect(r.gone()).toEqual([]);
  });

  it("take its approval out of the file too when one is there again: an old file put back, or a stop halfway through Remove", async () => {
    const removing = fs.readFileSync(at("c/removing.json"), "utf8");
    yes(WHO, "B".repeat(22)); fs.writeFileSync(at("c/removing.json"), removing);
    expect([get("c/approved.json").length, names()]).toEqual([2, ["attic"]]);
    const r = make();
    await go(r, refused); await go(r, refused);
    expect(r.gone()).toMatchObject([{ id: WHO.node }]);
    expect([names(), get("c/approved.json").length, leaving(at("c"))]).toEqual([["attic"], 1, {}]);
  });

  it("say that no project's code ever went to a Mac", async () => {
    const mac = { ...WHO, node: "nMac", name: "mini", system: "macOS" };
    yes(mac, "C".repeat(22)); letGo(mac.node, { dir: at("c") });
    const r = removals({ dir: at("c"), attempt: async () => refused, stopJobs: () => 0, now: () => t } as any);
    for (let i = 0; i < 2; i++) { r.go(mac.node); await new Promise((ok) => setTimeout(ok, 5)); t += 60_000; }
    expect(r.gone()).toMatchObject([{ id: mac.node, bare: true }]);
  });

  it("start over when it got in, or didn't answer, in between", async () => {
    const r = make();
    for (const s of [refused, { state: "off" }, refused, { state: "in" }, refused]) await go(r, s);
    expect(leaving(at("c"))[WHO.node]).toMatchObject({ last: { state: "refused" } });
    expect(get("c/settings.json")[WHO.node]).toEqual({ mine: 1 });
    await go(r, { ...refused, closed: false });
    expect(r.gone()).toMatchObject([{ answers: true }]);
  });

  it("don't count two within seconds", async () => {
    const r = make();
    await go(r, refused); t -= 58_000; await go(r, refused);
    expect(Object.keys(leaving(at("c")))).toEqual([WHO.node]);
  });

  it("don't count two with hours between them: the board was off or asleep", async () => {
    const r = make();
    await go(r, refused); t += 3 * 60 * 60_000; await go(r, refused);
    expect(r.gone()).toEqual([]);
    await go(r, refused);
    expect(r.gone()).toMatchObject([{ id: WHO.node }]);
  });

  it("stay at removing for as long as it is off", async () => {
    const r = make();
    for (let i = 0; i < 5; i++) await go(r, { state: "off" });
    expect(leaving(at("c"))[WHO.node]).toMatchObject({ last: { state: "off" } });
  });

  it("change nothing when it was approved again while one was under way", async () => {
    let end = (_: any) => {};
    const r = removals({ dir: at("c"), attempt: () => new Promise((ok) => { end = ok; }), stopJobs: () => 0, now: () => t } as any);
    r.go(WHO.node); yes(WHO, "B".repeat(22)); end(refused); await new Promise((ok) => setTimeout(ok, 5));
    expect([names().sort(), leaving(at("c"))]).toEqual([["attic", "workshop"], {}]);
  });
});

describe("a job that runs there", { timeout: 60_000 }, () => {
  const h = heavyE2E();
  it("is stopped, says why, and no other starts", async () => {
    const { dir: d, laptop, home } = h.paths(), state = d + "/state-root", computers = state + "/.computers";
    fs.mkdirSync(computers, { recursive: true, mode: 0o700 });
    for (const f of ["home", "tmp"]) fs.mkdirSync(`${home}/${f}`);
    fs.writeFileSync(d + "/pc-bin/pnpm", "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    fs.writeFileSync(d + "/ssh-added", `#!/usr/bin/env bash\nfor cmd; do :; done\nif [[ "$cmd" == *"ringmaster-computer check studio" ]]; then [ ! -e ${d}/slow ] || { : > ${d}/checking; sleep 2; }; printf 'approval ${"A".repeat(22)}\\nok\\n'; exit 0; fi\ncd ${home} && exec env -i HOME=${home} PATH="$PATH" bash -c "$cmd"\n`, { mode: 0o755 });
    const k = keyFile(d, { keys: [key.entry] });
    fs.writeFileSync(d + "/keys.mjs", `import { registerHooks } from "node:module";
registerHooks({ load(url, c, next) { const r = next(url, c); if (!url.endsWith("/core/press-sign.mjs")) return r;
  return { ...r, source: Buffer.from(r.source).toString().replace('"/etc/ringmaster/press-keys.json"', ${JSON.stringify(JSON.stringify(k.file))}).replace("owner = 0", "owner = ${k.owner}") }; } });
`);
    fs.writeFileSync(computers + "/settings.json", JSON.stringify({ [WHO.node]: { kinds: { suite: 1, build: 1, capture: 1 } } }));
    yes(WHO, "A".repeat(22), computers, [{ name: "proj", root: laptop }]);
    fs.writeFileSync(laptop + "/long.sh", `echo $$ > ${d}/job-pid; sleep 60; echo done > ${d}/finished\n`);
    const env = h.env({ HEAVY_SSH: d + "/ssh-added", RINGMASTER_STATE_ROOT: state, NODE_OPTIONS: `--import ${d}/keys.mjs`, HEAVY_POLL_MS: "50", HEAVY_RESULT: d + "/result" }) as Record<string, string>;
    const start = (on = ["--on", "workshop"]) => { const c = spawn(path.join(ROOT, "bin/ringmaster"), ["heavy", "t989", "--kind", "suite", ...on, "sh", "long.sh"], { cwd: laptop, env: { ...env, STUB_PC: "off" }, stdio: ["ignore", "pipe", "pipe"] }); let out = ""; for (const s of [c.stdout, c.stderr]) s.on("data", (b) => { out += b; }); return new Promise<{ code: number | null; out: string }>((ok) => c.on("exit", (code) => ok({ code, out }))); };
    const job = start();
    await expect.poll(() => fs.existsSync(d + "/job-pid"), { timeout: 20_000 }).toBe(true);
    // the heavy-jobs folder is the test's own: its cards, read as the board does
    const cardsNow = () => fs.readdirSync(`${env.HEAVY_LOCK_DIR ?? d}/heavy-jobs`, { withFileTypes: true }).filter((f) => f.name.endsWith(".json")).map((f) => ({ ...JSON.parse(fs.readFileSync(path.join(f.parentPath, f.name), "utf8")), pid: Number(f.name.split(".")[0]) }));
    const cards = cardsNow();
    expect(cards).toMatchObject([{ machine: WHO.node, state: "running" }]);
    expect(stopJobsOn("nOther", cards as ReturnType<typeof jobs>)).toBe(0);
    letGo(WHO.node, { dir: computers });
    expect(stopJobsOn(WHO.node, cards as ReturnType<typeof jobs>)).toBe(1);
    expect((await job).code).toBe(143);
    expect(JSON.parse(fs.readFileSync(d + "/result", "utf8"))).toMatchObject({ ran: false, why: "workshop is being removed, so the board stopped the job there" });
    const pid = Number(fs.readFileSync(d + "/job-pid", "utf8"));
    await expect.poll(() => { try { process.kill(pid, 0); return "runs"; } catch { return "ended"; } }, { timeout: 15_000 }).toBe("ended");
    expect(fs.existsSync(d + "/finished")).toBe(false);
    expect(await start()).toMatchObject({ code: 75, out: expect.stringContaining("workshop is being removed") });
    // Remove during the check before a job, which would otherwise go on elsewhere and be stopped there
    yes(WHO, "A".repeat(22), computers, [{ name: "proj", root: laptop }]);
    fs.writeFileSync(d + "/slow", ""); fs.rmSync(d + "/job-pid");
    const early = start([]);
    await expect.poll(() => fs.existsSync(d + "/checking"), { timeout: 20_000 }).toBe(true);
    letGo(WHO.node, { dir: computers });
    expect(stopJobsOn(WHO.node, cardsNow() as ReturnType<typeof jobs>)).toBe(1);
    const { code, out } = await early;
    expect([code, out]).toEqual([143, expect.stringContaining("workshop is being removed; nothing ran there")]);
    expect(out).not.toContain("on laptop");
    expect(fs.existsSync(d + "/job-pid")).toBe(false);
  });
});

describe("Remove on the board", { timeout: 30_000 }, () => {
  let child: ChildProcess | null = null, port = 0;
  const hash = (s: string) => crypto.createHash("sha256").update(s).digest("hex"), now = new Date().toISOString();
  const phone = "p".repeat(43), laptop = "l".repeat(43);
  const serve = async () => {
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(RINGMASTER|HEAVY)_/.test(k)));
    child = spawn(process.execPath, [`${ROOT}/test/helpers/keyed-board.mjs`, at("etc-ringmaster/press-keys.json")], { cwd: at("shop"), stdio: ["ignore", "pipe", "pipe"],
      env: { ...env, HOME: dir, RINGMASTER_CONFIG: at("machine.json"), RINGMASTER_HARNESS: at("h"), RINGMASTER_STATE: at("state"), RINGMASTER_STATE_ROOT: at("state"), RINGMASTER_BOARD_DIST: at("dist"), RINGMASTER_NOTIFY: "off", RINGMASTER_ASKER: "off", HEAVY_LOCK_DIR: at("locks"), HEAVY_SSH: at("ssh"), REMOVAL_MS: "400" } });
    await new Promise<void>((ok, no) => { let out = ""; child!.stdout!.on("data", (d) => { out += d; const m = /localhost:(\d+)/.exec(out); if (m) { port = Number(m[1]); ok(); } }); child!.stderr!.on("data", (d) => { out += d; }); child!.on("exit", (c) => no(new Error(`board exited ${c}: ${out}`))); });
  };
  const send = (method: string, url: string, { token = phone, from = "100.64.0.2", body, origin = `https://${HOST}` }: { token?: string; from?: string; body?: object; origin?: string } = {}) => new Promise<any>((ok, no) => {
    const req = http.request({ host: "127.0.0.1", port, method, path: url, headers: { host: HOST, "x-forwarded-for": from, "x-forwarded-proto": "https", cookie: `__Host-ringmaster=${token}`, origin, "content-type": "application/json" } }, (res) => { let t = ""; res.on("data", (d) => { t += d; }); res.on("end", () => { let v = {}; try { v = JSON.parse(t); } catch {} ok({ status: res.statusCode, ...v }); }); });
    req.on("error", no); req.end(body && JSON.stringify(body));
  });
  const added = async () => (await send("GET", "/api/computers")).computers.filter((c: any) => !c.old);
  const ssh = (text: string) => put("ssh", `#!/bin/bash\n${text === "in" ? "exit 0" : `printf '%s' '${text}' >&2; exit 255`}\n`, 0o755);

  beforeEach(() => {
    put("shop/.ringmaster/config.json", { name: "shop" });
    put("shop/.ringmaster/team-status.json", { updated: "x", people: [], done: [] });
    put("machine.json", { designer: "Sam", computer: "studio", projects: [at("shop")], remoteHost: HOST, tailscale: { cli: at("tailscale") } });
    put("dist/index.html", "<title>the board</title>");
    const old = new Date(Date.now() - 3600_000).toISOString();
    put("state/.devices/devices.json", [{ id: "d1", hash: hash(phone), name: "iPhone", added: now, seen: now }, { id: "d2", hash: hash(laptop), name: "Chrome on Linux", added: old, seen: old }]);
    for (const [who, name] of [[WHO, "workshop"], [{ ...WHO, node: "nPhone", address: "100.64.0.2" }, "iphone"]] as const) put(`who/${who.address}`, { Node: { StableID: who.node, Name: `${name}.example-tail.ts.net.`, Addresses: [`${who.address}/32`], Hostinfo: { OS: "linux" } }, UserProfile: { LoginName: "sam@example.test" } });
    put("tailscale", `#!/bin/sh\ncase "$1" in whois) cat ${dir}/who/$3 ;; ping) exit 0 ;; *) exit 64 ;; esac\n`, 0o755);
    yes(WHO, "A".repeat(22), at("state/.computers"));
    ssh("in");
  });
  afterEach(() => { child?.removeAllListeners("exit"); child?.kill(); child = null; });

  it("says removing while studio gets in, and removed once it is refused", async () => {
    await serve();
    expect(await added()).toMatchObject([{ id: WHO.node, state: "unchecked" }]);
    expect(await send("POST", "/api/computers/remove", { body: { id: WHO.node } })).toEqual({ status: 200, ok: true });
    await expect.poll(async () => (await added())[0], { timeout: 5000 }).toEqual({ id: WHO.node, name: "workshop", state: "removing", projects: ["shop"], jobs: [], tried: "in" });
    // nothing else can be asked of it now
    for (const what of ["check", "settings"]) expect((await send("POST", `/api/computers/${what}`, { body: { id: WHO.node } })).status).toBe(404);
    ssh(CLOSED);
    await expect.poll(added, { timeout: 10_000 }).toEqual([]);
    expect((await send("GET", "/api/computers")).removed).toEqual([{ id: WHO.node, name: "workshop", at: expect.any(String), answers: false }]);
    expect((await send("POST", "/api/computers/remove", { body: { id: WHO.node } })).status).toBe(404);
  });

  it("lists it once when Remove was pressed while the list was being made", async () => {
    put("tailscale", `#!/bin/sh\ncase "$1" in whois) cat ${dir}/who/$3 ;; ping) exit 0 ;; status) : > ${dir}/listing; sleep 1 ;; *) exit 64 ;; esac\n`, 0o755);
    await serve();
    const list = added();
    await expect.poll(() => fs.existsSync(at("listing")), { timeout: 5000 }).toBe(true);
    await send("POST", "/api/computers/remove", { body: { id: WHO.node } });
    expect(await list).toMatchObject([{ id: WHO.node, state: "removing" }]);
  });

  it("goes on with one that was being removed when the board stopped", async () => {
    letGo(WHO.node, { dir: at("state/.computers") }); ssh(CLOSED);
    await serve();
    await expect.poll(added, { timeout: 10_000 }).toEqual([]);
  });

  it("offers the browser on that computer, and ends only one of those, when asked", async () => {
    await serve();
    expect((await added())[0].browsers).toBeUndefined();
    await send("GET", "/api/devices", { token: laptop, from: WHO.address }); // its next visit says where it is
    await expect.poll(async () => (await added())[0].browsers, { timeout: 5000 }).toEqual([{ id: "d2", name: "Chrome on Linux" }]);
    expect((await send("GET", "/api/computers", { token: laptop, from: WHO.address })).computers.at(-1).browsers).toEqual([{ id: "d2", name: "Chrome on Linux", here: true }]);
    expect((await send("POST", "/api/computers/remove", { body: { id: WHO.node, browsers: ["d1"] } })).status).toBe(200); // the phone isn't on it
    expect((await send("GET", "/api/devices")).devices.map((d: any) => d.id)).toEqual(["d1", "d2"]);
    expect((await added())[0]).toMatchObject({ state: "removing", browsers: [{ id: "d2" }] });
    expect((await send("POST", "/api/computers/remove", { body: { id: WHO.node, browsers: ["d2"] } })).status).toBe(200);
    expect((await send("GET", "/api/devices")).devices.map((d: any) => d.id)).toEqual(["d1"]);
    expect((await send("GET", "/api/computers", { token: laptop, from: WHO.address })).status).toBe(403);
  });

  it("takes it from an approved device on the board's own page only", async () => {
    await serve();
    expect((await send("POST", "/api/computers/remove", { token: "x", body: { id: WHO.node } })).status).toBe(403);
    expect((await send("POST", "/api/computers/remove", { origin: "https://evil.example", body: { id: WHO.node } })).status).toBe(403);
    expect((await send("GET", "/api/computers/remove")).status).toBe(404);
    expect((await added())[0].state).toBe("unchecked");
  });
});
