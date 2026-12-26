// T894: each round of a study keeps its own address (core/previews.mjs publishPreview): <name>/round-N/, the bare
// address the newest, all inside the study's folder so removing it removes every round.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { forgetScans, openProjectStudy, publishPreview, published, recordPublish, startPreviews, studiesIndex } from "../core/previews.mjs";

const TS = "laptop.example-tail.ts.net";
let home: string, dir: string, srv: { port: number; close: () => Promise<void> };
const put = (f: string, v: string) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, v); };
const page = (files: Record<string, string>) => {
  const f = fs.mkdtempSync(home + "/page-");
  for (const [k, v] of Object.entries(files)) put(`${f}/${k}`, v);
  return f;
};
const get = (p: string) => new Promise<{ status: number; text: string; to?: string }>((resolve, reject) => {
  http.get({ host: "127.0.0.1", port: srv.port, path: p }, res => { let t = ""; res.on("data", d => t += d); res.on("end", () => resolve({ status: res.statusCode!, text: t, to: res.headers.location })); }).on("error", reject);
});
/** What a visitor gets there: a page is read at its key, without the script the server puts first (T1041). */
const text = async (p: string) => {
  const r = await get(p);
  if (r.to) return (await get(new URL(r.to, `http://p${p}`).pathname)).text.replace(/<script>[^]*?<\/script>/, "");
  return r.status === 200 ? r.text : r.status;
};
const publish = (name: string, files: Record<string, string>, more = {}) => publishPreview(name, page(files), { dir, remoteHost: TS, study: true, ...more });

beforeAll(async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  home = fs.mkdtempSync(path.join(os.tmpdir(), "t894-"));
  dir = home + "/previews";
  srv = await startPreviews({ dir, port: 0, remoteHost: TS });
});
afterAll(async () => { vi.restoreAllMocks(); await srv.close(); fs.rmSync(home, { recursive: true, force: true }); });

describe("a study's rounds", () => {
  it("each publish keeps its own address, files and all, and the bare one shows the newest", async () => {
    const url = `https://${TS}/preview/rounds/`;
    expect(publish("rounds", { "index.html": "one", "img/a.png": "a1", "old.txt": "old" })).toBe(url);
    expect(publish("rounds", { "index.html": "two", "img/a.png": "a2" })).toBe(url);
    expect(await text("/rounds/")).toBe("two");
    expect(await text("/rounds/old.txt")).toBe(404);
    expect(await text("/rounds/round-1/")).toBe("one");
    expect(await text("/rounds/round-1/img/a.png")).toBe("a1");
    expect(await text("/rounds/round-1/old.txt")).toBe("old");
    expect(await text("/rounds/round-2/")).toBe("two");
    expect(await text("/rounds/round-2/img/a.png")).toBe("a2");
    expect(await text("/rounds/round-3/")).toBe(404);
    publish("rounds", { "index.html": "three" });
    for (const [p, v] of [["", "three"], ["round-1/", "one"], ["round-2/", "two"], ["round-3/", "three"]]) expect(await text(`/rounds/${p}`)).toBe(v);
    expect(fs.readdirSync(dir).filter(f => f.startsWith(".") && f !== ".studies.json")).toEqual([]); // no copy left half made
  });

  it("a study published once opens at the bare address as before", async () => {
    publish("once", { "index.html": "only", "a.css": "x" });
    expect(await text("/once/")).toBe("only");
    expect(await text("/once/a.css")).toBe("x");
    expect(published("once", dir)).toBe(true);
  });

  it("a study published before rounds were kept has its page as round 1 after the next publish", async () => {
    put(dir + "/older/index.html", "before");
    put(dir + "/older/round-1/note.txt", "its own folder");
    recordPublish("older", { project: "p", study: true, dir });
    publishPreview("older", page({ "index.html": "after" }), { dir, remoteHost: TS }); // no --study: its record has the mark
    expect(await text("/older/")).toBe("after");
    expect(await text("/older/round-1/")).toBe("before");
    expect(await text("/older/round-1/round-1/note.txt")).toBe("its own folder");
    expect(await text("/older/round-2/")).toBe("after");
  });

  it("a later publish that names no study keeps the rounds there are", async () => {
    publish("kept", { "index.html": "one" });
    publishPreview("kept", page({ "index.html": "two" }), { dir, remoteHost: TS });
    expect(await text("/kept/round-1/")).toBe("one");
    expect(await text("/kept/round-2/")).toBe("two");
  });

  it("the studies list has the study once, on its newest page", () => {
    publish("listed", { "index.html": "<title>First</title>" });
    publish("listed", { "index.html": "<title>Second</title>" });
    const rows = studiesIndex({ dir, remoteHost: TS, port: srv.port }).filter(s => s.path.includes("/listed/"));
    expect(rows.map(s => [s.name, s.title, s.url])).toEqual([["listed", "Second", `https://${TS}/preview/listed/`]]);
  });

  it("removing the study's folder removes every round, and the next publish starts at round 1", async () => {
    publish("gone", { "index.html": "one" });
    publish("gone", { "index.html": "two" });
    fs.rmSync(dir + "/gone", { recursive: true });
    for (const p of ["", "round-1/", "round-2/"]) expect(await text(`/gone/${p}`)).toBe(404);
    publish("gone", { "index.html": "again" });
    expect(await text("/gone/round-1/")).toBe("again");
    expect(await text("/gone/round-2/")).toBe(404);
  });

  it("a round's address takes a number only and never leaves the study's folder", async () => {
    publish("strict", { "index.html": "one" });
    publish("strict", { "index.html": "two" });
    put(home + "/outside.txt", "outside");
    for (const p of ["round-../", "round-..%2f..%2f..%2foutside.txt", "round-1/../../../outside.txt", "round-1/%2e%2e/%2e%2e/%2e%2e/outside.txt", "round-x/", "round-/", "round-0/", "round--1/", "round-1.5/", "round-01/", "round-1%00/", ".rounds"])
      expect([p, await text(`/strict/${p}`)]).toEqual([p, 404]);
  });

  it("what the rounds' mark holds is never read, so it can't name a path", async () => {
    publish("count", { "index.html": "one" });
    fs.writeFileSync(dir + "/count/.rounds", "../../outside");
    publish("count", { "index.html": "two" });
    expect(await text("/count/round-1/")).toBe("one");
    expect(await text("/count/round-2/")).toBe("two");
  });

  it("a name linked by hand to a folder outside gives no round, nor does a round folder that is a link", async () => {
    put(home + "/private/index.html", "private");
    fs.symlinkSync(home + "/private", dir + "/linked");
    publish("linked", { "index.html": "one" });
    fs.symlinkSync(home + "/private", dir + "/linked/round-7");
    publish("linked", { "index.html": "two" });
    for (const [p, v] of [["", "two"], ["round-1/", "one"], ["round-2/", "two"], ["round-3/", 404], ["round-7/", 404]]) expect(await text(`/linked/${p}`)).toBe(v);
    expect(fs.readFileSync(home + "/private/index.html", "utf8")).toBe("private");
  });

  it("a page made from the published folder doesn't carry the earlier rounds in, nor links and dotfiles", async () => {
    publish("copied", { "index.html": "one" });
    const next = page({ "index.html": "two", "round-1/index.html": "not round one", "round-9/index.html": "nine", "Round-8/index.html": "eight", ".env": "SECRET=1" });
    fs.symlinkSync(home, next + "/link");
    publishPreview("copied", next, { dir, remoteHost: TS, study: true });
    expect(await text("/copied/round-1/")).toBe("one");
    expect(await text("/copied/round-2/")).toBe("two");
    expect(await text("/copied/round-9/")).toBe(404);
    expect(await text("/copied/Round-8/")).toBe(404); // the same folder as round-8 on a disk that ignores case
    expect(fs.readdirSync(dir + "/copied/round-2")).toEqual(["index.html"]);
  });
});

describe("what isn't a study keeps no rounds", () => {
  it("a site or game preview is replaced whole, its own round-1 folder copied as it is", async () => {
    publish("site", { "index.html": "one", "old.txt": "x" }, { study: undefined });
    publish("site", { "index.html": "two", "round-1/index.html": "its own" }, { study: undefined });
    expect(await text("/site/")).toBe("two");
    expect(await text("/site/old.txt")).toBe(404);
    expect(await text("/site/round-1/")).toBe("its own");
    expect(await text("/site/round-2/")).toBe(404);
  });

  it("a project study's copy, made again when the board opens it, isn't a round", async () => {
    const root = home + "/game", projects = [{ name: "game", root }];
    put(root + "/pages/intro-study/index.html", "one");
    forgetScans();
    openProjectStudy("game--pages-intro-study", { projects, dir, remoteHost: TS });
    put(root + "/pages/intro-study/index.html", "two");
    fs.utimesSync(root + "/pages/intro-study/index.html", new Date(Date.now() + 5000), new Date(Date.now() + 5000));
    openProjectStudy("game--pages-intro-study", { projects, dir, remoteHost: TS });
    expect(await text("/game--pages-intro-study/")).toBe("two");
    expect(await text("/game--pages-intro-study/round-1/")).toBe(404);
  });
});

it("`previews publish --study` twice keeps both rounds", () => {
  const prev = home + "/cli";
  put(home + "/machine.json", JSON.stringify({ previewsDir: prev, remoteHost: TS }));
  const cli = (...a: string[]) => spawnSync("node", [path.resolve(__dirname, "../core/previews.mjs"), "publish", ...a], { encoding: "utf8", cwd: home, env: { ...process.env, RINGMASTER_CONFIG: home + "/machine.json" } });
  for (const t of ["one", "two"]) {
    const r = cli("cli-study", page({ "index.html": t }), "--study");
    expect([r.status, r.stdout.trim()]).toEqual([0, `https://${TS}/preview/cli-study/`]);
  }
  expect(["", "round-1/", "round-2/"].map(p => fs.readFileSync(`${prev}/cli-study/${p}index.html`, "utf8"))).toEqual(["two", "one", "two"]);
});
