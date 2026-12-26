// T1013: the iPhone app signs approvals with a key of its own. The one check (core/press-sign.mjs) takes that signature for
// the press it was made for and nothing else, never as a passkey's or a passkey's as it; and the board asks for it, shows a new
// one on /keys, and counts none that isn't saved.
import { spawn, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { codeOf } from "../board/src/passkey";
import { newCode } from "../core/board/devices.mjs";
import { keysShown, newKey, touch } from "../core/board/press-touch.mjs";
import { PRESSES, addPress, appMessage, checkPress, confirmed, joinPayload, keyOf, place, pressKeys, pressPayload, questionHash, signedJoin, signedPress, verifySigned } from "../core/press-sign.mjs";
import { appKey, BOARD, keyFile, passkey } from "./helpers/passkey";

const TS = new URL(BOARD).host, HEAD = "0123456789abcdef0123456789abcdef01234567";
const QUESTION = { id: "D-T1m", title: "Merge T1?", q: "It passed.", rec: "Merge", options: ["Merge", "Hold"], branch: "feature/t1-x", head: HEAD };
const line = { id: "D-T1m", title: "Merge T1?", words: "Merge", question: questionHash(QUESTION), branch: "feature/t1-x", head: HEAD }, second = { id: "L-T6", title: "T6", words: "Good", question: "q", branch: "feature/t6-x", head: HEAD };

describe("the check on the app's signature", () => {
  let dir: string, p: { project: string; data: string; state: string };
  beforeEach(() => { dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "t1013-"))); p = { project: `${dir}/site`, data: `${dir}/data`, state: `${dir}/state` }; for (const d of Object.values(p)) fs.mkdirSync(d); });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));
  const saved = (...entries: object[]) => pressKeys(keyFile(dir, { keys: entries, cutover: {} }));
  const text = (items: object[] = [line], more = {}) => pressPayload({ project: p.project, items, ...more });

  it("signs one fixed text: a label, the board's address and the payload", () => {
    expect(appMessage(BOARD, '{"v":1}').toString("utf8")).toBe(`ringmaster.app-press.v1\n${BOARD}\n{"v":1}`);
  });
  // the app's own tests hold the same file (SigningTests.swift)
  it("reads the phone's key, code and signature as the phone writes them", () => {
    const it = JSON.parse(fs.readFileSync(new URL("../ios/RingmasterTests/press-key.json", import.meta.url), "utf8")), sent = { id: it.id, name: "iPhone app", alg: -7, publicKey: it.publicKey };
    expect(crypto.createHash("sha256").update(Buffer.from(it.publicKey, "base64url")).digest("base64url")).toBe(it.id);
    expect(newKey(sent, { app: it.board })).toBe(""); expect(keysShown({ state: "none", keys: [], cutover: {} }).waiting).toContainEqual({ id: it.id, name: "iPhone app", origin: it.board, app: true, code: it.code });
    expect(verifySigned({ payload: it.payload, id: it.id, kind: "app", signature: it.signature }, saved({ ...sent, kind: "app", board: it.board }))).toMatchObject({ ok: true, payload: { items: [{ words: "Merge" }, { words: "Good" }] } });
  });
  it("refuses a text that names a part twice, which the phone and the board could read differently", () => {
    const key = appKey(), keys = saved(key.entry), payload = text();
    for (const twice of [payload.replace('"words":"Merge"', '"words":"Hold","words":"Merge"'), payload.replace('"v":1', '"v":1,"v":1'), payload.replace('"v":1', '"v": 1')]) expect(verifySigned(key.sign(twice), keys)).toMatchObject({ ok: false });
  });
  it("takes a good one, and nothing in it can be changed", () => {
    const key = appKey(), keys = saved(passkey().entry, key.entry), payload = text(), signed = key.sign(payload);
    expect(verifySigned(signed, keys)).toMatchObject({ ok: true, payload: { items: [line] }, key: { id: key.id, kind: "app", board: BOARD } });
    for (const [bad, why] of [
      [{ ...signed, payload: payload.replace("Merge", "Merge!") }, "its signature is wrong"], [{ ...signed, signature: appKey().sign(payload).signature }, "its signature is wrong"],
      [{ ...signed, signature: "AAAA" }, "its signature is wrong"], [{ ...signed, signature: "not base64!" }, "its signature can't be read"], [{ ...signed, signature: undefined }, "its signature can't be read"],
      [{ ...signed, payload: "{" }, "its signature can't be read"], [{ ...signed, payload: "null" }, "its signature can't be read"],
      [{ ...signed, signature: key.over(Buffer.from(payload)) }, "its signature is wrong"], [{ ...signed, signature: key.over(appMessage("https://other.example", payload)) }, "its signature is wrong"],
      // the right key over the right text, as the two numbers side by side and not DER
      [{ ...signed, signature: crypto.sign("sha256", appMessage(BOARD, payload), { key: key.privateKey, dsaEncoding: "ieee-p1363" }).toString("base64url") }, "its signature is wrong"],
    ] as const) expect([bad, verifySigned(bad, keys)]).toEqual([bad, { ok: false, why }]);
    for (const odd of ['{"v":2,"items":[]}', '{"v":1}', "[]", "7"]) expect(verifySigned(key.sign(odd), keys)).toEqual({ ok: false, why: "its signature isn't a press's" });
  });
  it("an app's never passes as a passkey's, nor a passkey's as an app's, whatever either says it is", () => {
    const app = appKey(), web = passkey("ES256", BOARD), keys = saved(app.entry, web.entry), payload = text(), mine = app.sign(payload), theirs = web.sign(payload);
    for (const bad of [{ ...mine, kind: undefined }, { ...theirs, kind: "app" }, { ...theirs, id: app.id }, { ...theirs, id: app.id, kind: "app" }, { ...mine, id: web.id }, { ...mine, id: web.id, kind: undefined }, { ...theirs, ...mine, kind: undefined }, { ...theirs, kind: "passkey" }])
      expect([bad, verifySigned(bad, keys).ok]).toEqual([bad, false]);
    // one secret in both rows, so only what is signed tells them apart: what a browser has it sign isn't the app's text, nor the reverse
    const both = saved({ ...web.entry, id: "web0" }, { ...app.entry, id: "app0" }, { id: "same", name: "x", kind: "app", board: BOARD, alg: -7, publicKey: web.entry.publicKey }, { id: "twin", name: "x", origin: BOARD, alg: -7, publicKey: app.entry.publicKey });
    expect(verifySigned({ payload, id: "same", kind: "app", signature: theirs.signature }, both)).toEqual({ ok: false, why: "its signature is wrong" });
    expect(verifySigned({ ...theirs, id: "twin", signature: mine.signature }, both)).toEqual({ ok: false, why: "its signature is wrong" });
    expect(verifySigned({ ...theirs, id: "web0" }, both).ok && verifySigned({ ...mine, id: "app0" }, both).ok).toBe(true);
  });
  it("one that isn't in the saved file signs nothing", () => {
    const why = "it is signed by a key that isn't registered";
    expect(verifySigned(appKey().sign(text()), saved(passkey().entry, appKey().entry))).toEqual({ ok: false, why });
  });
  it("a record that isn't a P-256 key for an https board makes the file bad", () => {
    const { entry } = appKey(), web = passkey().entry;
    expect(keyOf(entry)).toMatchObject({ kind: "app", board: BOARD }); expect(keyOf(entry)).not.toHaveProperty("origin");
    for (const bad of [appKey(BOARD, "P-384").entry, appKey(BOARD, "secp256k1").entry, { ...entry, alg: -8 }, { ...passkey("EdDSA").entry, origin: undefined, kind: "app", board: BOARD }, { ...entry, board: undefined }, { ...entry, board: "http://localhost:4777" }, { ...entry, board: `${BOARD}/` }, { ...entry, board: undefined, origin: BOARD }, { ...entry, origin: BOARD }, { ...entry, kind: "watch" }, { ...web, kind: "watch" }, { ...entry, publicKey: "AAAA" }])
      expect([bad, saved(web, bad).state]).toEqual([bad, "bad"]);
  });

  describe("asked for and taken (touch)", () => {
    const now = Date.parse("2026-12-26T10:00:00Z"), ask = (keys: object, over: object) => touch({ keys, project: p.project, a: {}, lines: [line], app: BOARD, rows: [], now, ...over } as any);
    it("asks for this press, and takes its signature with the kind kept", () => {
      const key = appKey(), keys = saved(passkey("ES256", BOARD).entry, key.entry), { sign } = ask(keys, {});
      expect(sign).toEqual({ payload: expect.any(String), app: true, allow: [key.id] });
      expect(JSON.parse(sign.payload)).toMatchObject({ v: 1, project: place(p.project), items: [line], at: "2026-12-26T10:00:00.000Z" });
      const signed = key.sign(sign.payload);
      expect(ask(keys, { a: { signed: { ...signed, extra: "no" } } })).toEqual({ go: true, signed });
    });
    it("refuses another project's, a stale one, a spent number, changed items and another board's, and asks for no second touch by itself", () => {
      const key = appKey(), other = appKey("https://other.example"), keys = saved(key.entry, other.entry), at = new Date(now).toISOString(), good = key.sign(text([line], { at }));
      const nonce = JSON.parse(good.payload).nonce, cases: [string, object, object?][] = [
        ["it was signed for another project", key.sign(pressPayload({ project: dir, items: [line], at }))],
        ["it was signed too long ago", key.sign(text([line], { at: "2026-12-26T09:49:59Z" }))], ["it was signed too long ago", key.sign(text([line], { at: "2026-12-26T10:01:01Z" }))], ["it was signed too long ago", key.sign(text([line], { at: "soon" }))],
        ["its one-time number was used before", good, { rows: [{ signed: { payload: JSON.stringify({ nonce }) } }] }],
        ["something else was signed", key.sign(text([{ ...line, words: "Hold" }], { at }))], ["something else was signed", key.sign(text([line, second], { at }))], ["something else was signed", good, { lines: [line, second] }],
        ["another kind of key signed it, or another board's", other.sign(text([line], { at }))],
      ];
      expect(ask(keys, { a: { signed: good } }).go).toBe(true);
      for (const [why, signed, more] of cases) expect(ask(keys, { a: { signed }, ...more })).toEqual({ error: `The board didn't take this phone's signature: ${why}. Nothing was done: press it again` });
    });
    it("a tray of two is one signature over both, whole and in order", () => {
      const key = appKey(), keys = saved(key.entry), lines = [line, second], a = { tray: true }, { sign } = ask(keys, { a, lines }), signed = key.sign(sign.payload);
      expect(JSON.parse(sign.payload).items).toEqual(lines);
      expect(ask(keys, { a: { ...a, signed }, lines }).go).toBe(true);
      for (const now of [[line], [second, line], [line, { ...second, head: "f".repeat(40) }]]) expect(ask(keys, { a: { ...a, signed }, lines: now }).go).toBeUndefined();
      expect(ask(keys, { a: { ...a, signed }, lines, changed: true }).go).toBeUndefined();
    });
    it("gives the app no way without its key: not in the trial, not for a changed question, not by a reason, not by a passkey", () => {
      const key = appKey(), web = passkey("ES256", BOARD), keys = saved(web.entry, key.entry), good = key.sign(text([line], { at: new Date(now).toISOString() }));
      for (const over of [{ changed: true }, { changed: true, a: { signed: good } }, { a: { unsigned: "cancelled" } }, { a: { signed: web.sign(good.payload) } }, { a: { signed: web.sign(good.payload), unsigned: "no-prompt" } }]) expect([over, ask(keys, over).go]).toEqual([over, undefined]);
      // none saved for this board: the board's page can still take it
      for (const none of [saved(web.entry), saved(web.entry, appKey("https://other.example").entry)]) for (const a of [{}, { signed: good }, { unsigned: "changed" }]) expect(ask(none, { a })).toMatchObject({ page: true, error: expect.stringContaining("Safari") });
    });
    it("a page is never offered the app's key, nor taken with it", () => {
      const key = appKey(), web = passkey("ES256", BOARD), keys = saved(key.entry, web.entry), page = { app: undefined, origin: BOARD }, { sign } = ask(keys, page);
      expect(sign.allow).toEqual([web.id]);
      expect(ask(keys, { ...page, a: { signed: key.sign(sign.payload) } }).go).toBeUndefined();
      expect(ask(keys, { ...page, a: { signed: web.sign(sign.payload) } }).go).toBe(true);
      const must = { ...keys, cutover: { [p.project]: "2020-01-01T00:00:00Z" } } as any;
      expect(ask({ ...must, keys: must.keys.slice(0, 1) }, page).error).toMatch(/^No key is registered for https:\/\/laptop\S+: make a passkey/);
      expect(ask(must, { ...page, origin: undefined }).error).toBe(`No key is registered for this address: open the board at ${BOARD} to approve`);
    });
  });

  it("every reader takes it as it takes a passkey's", () => {
    const key = appKey(), keys = saved(passkey().entry, key.entry), signed = key.sign(text([line, second])), row = { press: "p1", kind: "answer", ids: ["D-T1m", "L-T6"], status: "received", at: "2026-12-26T10:00:00Z" };
    const want = { id: "D-T1m", words: "Merge", item: QUESTION, branch: "feature/t1-x", head: HEAD }, past = { ...keys, cutover: { [p.project]: "2020-01-01T00:00:00Z" } } as any;
    addPress(p.data, { ...row, signed });
    expect(signedPress(p, want, keys)).toMatchObject({ ok: true, item: line });
    expect(signedPress(p, { id: "L-T6", words: "Good" }, keys).ok).toBe(true);
    expect(checkPress("merge", p, want, { keys: past })).toMatchObject({ ok: true, signed: true });
    for (const other of [{ words: "Hold" }, { head: "f".repeat(40) }, { branch: "feature/t2" }]) expect(checkPress("merge", p, { ...want, ...other }, { keys: past }).ok).toBe(false);
    expect(checkPress("merge", p, want, { keys: { ...past, keys: past.keys.slice(0, 1) } }).ok).toBe(false); // taken off the file, it signs nothing any more
    const sure = key.sign(text());
    addPress(p.data, { ...row, press: "p2", kind: "confirm", ids: ["D-T1m"], signed: sure });
    expect(confirmed(p, { press: "p2", text: "D-T1m" }, keys)).toBe("");
    expect(fs.readFileSync(path.join(p.data, PRESSES), "utf8").trim().split("\n").map(l => JSON.parse(l).signed.kind)).toEqual(["app", "app"]);
    addPress(p.data, { ...row, press: "p3", signed });
    expect(signedPress(p, want, keys)).toEqual({ ok: false, why: "its one-time number was used before" });
  });
  it("it lets no computer in, whatever it signed, where a passkey does", () => {
    const app = appKey(), web = passkey("ES256", BOARD), keys = saved(app.entry, web.entry), item = { kind: "computer", node: "n1", projects: [] }, payload = joinPayload({ nonce: "n", item, at: new Date().toISOString() });
    expect(signedJoin(web.sign(payload), keys).ok).toBe(true);
    expect(signedJoin(app.sign(payload), keys)).toEqual({ ok: false, why: "its signature isn't a press's" });
    expect(signedJoin(app.sign(text([item])), keys)).toEqual({ ok: false, why: "the app's key can't approve a computer" });
  });
});

describe("the board's server and the app", () => {
  let dir: string, repo: string, keyed: string, child: ChildProcess, port: number, token: string, key: ReturnType<typeof appKey>;
  const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v)); };
  const data = (f: string) => path.join(repo, ".ringmaster", f), rows = () => { try { return fs.readFileSync(data(PRESSES), "utf8").trim().split("\n").map(l => JSON.parse(l)); } catch { return []; } };
  const answers = () => { try { return JSON.parse(fs.readFileSync(data("decisions-answers.json"), "utf8")); } catch { return {}; } };
  const ask = (method: string, at: string, headers: Record<string, string>, body?: unknown) => new Promise<{ status: number; json: any }>((resolve, reject) => {
    const r = http.request({ host: "127.0.0.1", port, path: `/api/${at}${at.includes("?") ? "&" : "?"}project=proj`, method, headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...headers } }, res => { let t = ""; res.on("data", d => t += d); res.on("end", () => { let j = null; try { j = JSON.parse(t); } catch {} resolve({ status: res.statusCode!, json: j }); }); });
    r.on("error", reject); r.end(body === undefined ? undefined : JSON.stringify(body));
  });
  const passed = { host: TS, "user-agent": "Ringmaster/1", "x-forwarded-for": "100.64.0.2", "x-forwarded-proto": "https" };
  const app = (at: string, body?: unknown) => ask(body === undefined ? "GET" : "POST", at, { ...passed, "x-board-app": token }, body), local = (at: string, body?: unknown) => ask(body === undefined ? "GET" : "POST", at, { host: `localhost:${port}` }, body);
  const register = (keys: object[], cutover = {}) => { put(keyed, { keys, cutover }); fs.chmodSync(keyed, 0o644); };
  const press = async (id = "D-T1m", text = "Merge") => ({ kind: "answer", id, text, rev: (await app("state")).json.cardRevs[id] });
  const LOOK = { id: "L-T6", title: "T6", branch: "feature/t6-x", verifiedAt: HEAD };
  beforeEach(async () => {
    dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "t1013b-"))); repo = `${dir}/proj`; keyed = `${dir}/etc/press-keys.json`; key = appKey();
    fs.mkdirSync(`${dir}/etc`, { mode: 0o755 });
    put(data("config.json"), { name: "proj" }); put(data("decisions.json"), { decide: [QUESTION], look: [LOOK], run: [] }); put(data("next.json"), []);
    put(`${dir}/machine.json`, { designer: "Sam", projects: [repo], remoteHost: TS });
    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_")) env[k] = v;
    Object.assign(env, { RINGMASTER_CONFIG: `${dir}/machine.json`, RINGMASTER_HARNESS: `${dir}/h`, RINGMASTER_STATE: `${dir}/state`, RINGMASTER_STATE_ROOT: `${dir}/state`, RINGMASTER_BOARD_DIST: `${dir}/dist`, RINGMASTER_NOTIFY: "off" });
    port = await new Promise((resolve, reject) => {
      child = spawn("node", [path.join(__dirname, "helpers/keyed-board.mjs"), keyed], { env, stdio: ["ignore", "pipe", "pipe"] });
      let out = "";
      for (const s of [child.stdout!, child.stderr!]) s.on("data", d => { out += d; const m = /localhost:(\d+)/.exec(out); if (m) resolve(Number(m[1])); });
      child.on("exit", code => reject(new Error(`board exited ${code}: ${out}`)));
    });
    token = (await ask("POST", "pair", passed, { code: newCode(`${dir}/state/.devices`), app: true })).json.token;
  });
  afterEach(async () => { await new Promise(r => { child.once("exit", r); child.kill(); }); fs.rmSync(dir, { recursive: true, force: true }); });

  it("says what to sign with nothing done, takes the signed press once and keeps which kind signed it", async () => {
    register([passkey("ES256", BOARD).entry, key.entry], { [repo]: "2020-01-01T00:00:00Z" });
    const merge = await press(), asked = (await app("touch", merge)).json;
    expect(asked).toEqual({ ok: true, touch: true, sign: { payload: expect.any(String), app: true, allow: [key.id] } });
    expect([answers(), rows()]).toEqual([{}, []]);
    expect((await app("action", merge)).json).toMatchObject({ ok: false, sign: { app: true, allow: [key.id] } });
    const signed = key.sign(asked.sign.payload);
    expect((await app("action", { ...merge, signed })).status).toBe(200);
    expect(answers()).toEqual({ "D-T1m": "Merge" });
    expect(rows()).toMatchObject([{ status: "received", signed }, { status: "accepted" }]);
    expect(signedPress({ project: repo, data: path.dirname(data("x")) }, { id: "D-T1m", words: "Merge", item: QUESTION, branch: "feature/t1-x", head: HEAD }, pressKeys({ file: keyed, owner: process.getuid!() })).ok).toBe(true);
    const again = await app("action", { ...merge, signed });
    expect([again.status, again.json.error]).toEqual([400, expect.stringContaining("one-time number was used before")]);
    expect((await app("touch", await press("D-T1m", "Hold"))).json).toEqual({ ok: true, touch: false });
  });
  it("takes a tray of two with one signature, and none of it once one changed", async () => {
    register([key.entry]);
    const { kind: _k, ...a } = await press(), { kind: _l, ...b } = await press("L-T6", "Good"), tray = { kind: "answers", answers: [a, b], tray: true }, { sign } = (await app("touch", tray)).json, signed = key.sign(sign.payload);
    expect(JSON.parse(sign.payload).items).toMatchObject([{ id: "D-T1m", words: "Merge", head: HEAD }, { id: "L-T6", words: "Good" }]);
    put(data("decisions.json"), { decide: [QUESTION], look: [{ ...LOOK, title: "Another T6" }], run: [] });
    expect((await app("action", { ...tray, signed })).status).toBe(400);
    expect(answers()).toEqual({});
    put(data("decisions.json"), { decide: [QUESTION], look: [LOOK], run: [] });
    expect((await app("action", { ...tray, signed })).status).toBe(200);
    expect(answers()).toEqual({ "D-T1m": "Merge", "L-T6": "Good" });
  });
  it("an approval whose question changed isn't offered to sign, nor taken signed", async () => {
    register([key.entry]);
    const merge = await press(), signed = key.sign((await app("touch", merge)).json.sign.payload);
    put(data("decisions.json"), { decide: [{ ...QUESTION, q: "One finding is left open." }], look: [], run: [] });
    expect((await app("touch", merge)).json).toEqual({ ok: true, touch: true, refused: expect.stringContaining("has changed") });
    const r = await app("action", { ...merge, signed });
    expect([r.status, r.json.error, r.json.sign, answers()]).toEqual([400, expect.stringContaining("has changed"), undefined, {}]);
  });
  it("a new key from the app is shown as the app's, and signs nothing until it is saved with the command", async () => {
    register([passkey("ES256", BOARD).entry]);
    const sent = await app("press-keys", { ...key.sent, origin: "https://evil.example", kind: "passkey", board: "https://evil.example" }), code = await codeOf(key.sent);
    expect([sent.status, sent.json.waiting, sent.json.command]).toEqual([200, [{ id: key.id, name: "iPhone app", origin: BOARD, app: true, code }], undefined]);
    const merge = await press(), payload = pressPayload({ project: repo, items: [line] });
    expect((await app("touch", merge)).json).toEqual({ ok: true, touch: true });
    expect((await app("action", { ...merge, signed: key.sign(payload) })).status).toBe(428);
    expect(answers()).toEqual({});
    // the app can't write the root command; the page can, and it saves the key as the app's beside the one there was
    expect((await app(`press-keys?save=${encodeURIComponent(code)}`)).status).toBe(403);
    const { command } = (await local(`press-keys?save=${encodeURIComponent(code)}`)).json;
    put(keyed, /<<'EOF'[^\n]*\n([\s\S]*)\nEOF/.exec(command)![1]!); fs.chmodSync(keyed, 0o644);
    expect(JSON.parse(fs.readFileSync(keyed, "utf8")).keys).toEqual([expect.objectContaining({ origin: BOARD }), key.entry]);
    expect((await local("press-keys")).json).toMatchObject({ state: "ok", keys: [{ origin: BOARD }, { id: key.id, origin: BOARD, app: true, code }], waiting: [] });
    expect((await app("action", { ...merge, signed: key.sign((await app("touch", merge)).json.sign.payload) })).status).toBe(200);
  });
  it("a page can't make its key the app's, one waiting isn't swapped, and one that isn't P-256 is refused", async () => {
    const page = (await local("press-keys", { ...key.sent, kind: "app", board: BOARD }));
    expect(page.status).toBe(400); // a request with no page's address
    const web = passkey("ES256", BOARD).entry, from = await ask("POST", "press-keys", { host: `localhost:${port}`, origin: `http://localhost:${port}` }, { ...web, kind: "app", board: BOARD });
    expect(from.json.waiting).toEqual([expect.objectContaining({ id: web.id, origin: `http://localhost:${port}` })]); expect(from.json.waiting[0]).not.toHaveProperty("app");
    expect((await app("press-keys", web)).status).toBe(400);
    expect((await app("press-keys", key.sent)).status).toBe(200); expect((await app("press-keys", key.sent)).json.waiting).toHaveLength(2);
    expect((await app("press-keys", { ...appKey().sent, id: key.id })).status).toBe(400);
    for (const bad of [appKey(BOARD, "P-384").sent, { ...appKey().sent, alg: -8 }, { ...appKey().sent, name: "x'\nEOF" }, { ...appKey().sent, publicKey: "AAAA" }]) expect((await app("press-keys", bad)).status).toBe(400);
    expect((await ask("POST", "press-keys", { ...passed, "x-board-app": "made-up" }, key.sent)).status).toBe(403);
  });
  it("a file that can't be trusted refuses the app's approvals too", async () => {
    register([key.entry]); const merge = await press(); fs.chmodSync(keyed, 0o666);
    expect((await app("touch", merge)).json).toEqual({ ok: true, touch: true, refused: expect.stringContaining("can be written by others") });
    expect(await app("action", { ...merge, signed: key.sign(pressPayload({ project: repo, items: [line] })) })).toMatchObject({ status: 400, json: { error: expect.stringContaining("can be written by others") } });
  });
});
