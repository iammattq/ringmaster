// `ringmaster previews` (core/previews.mjs): one folder on localhost, behind tailscale serve --set-path /preview.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

let dir: string, srv: { port: number; close: () => Promise<void> };
const TS = "laptop.example-tail.ts.net";
const put = (f: string, v: string) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, v); };
function get(p: string, host = `127.0.0.1:${srv.port}`, method = "GET") {
  return new Promise<{ status: number; headers: http.IncomingHttpHeaders; text: string }>((resolve, reject) => {
    const r = http.request({ host: "127.0.0.1", port: srv.port, path: p, method, headers: { host } }, res => { let t = ""; res.on("data", d => t += d); res.on("end", () => resolve({ status: res.statusCode!, headers: res.headers, text: t })); });
    r.on("error", reject); r.end();
  });
}

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "previews-test-"));
  process.env.RINGMASTER_CONFIG = dir + "/machine.json";
  put(dir + "/p/phone/index.html", "<p>phone</p>");
  put(dir + "/p/phone/assets/a.js", "1");
  put(dir + "/p/phone/.env", "SECRET=1");
  put(dir + "/p/empty/readme.txt", "no index");
  put(dir + "/outside.txt", "outside");
  fs.symlinkSync(dir + "/outside.txt", dir + "/p/phone/link.txt");
  const { startPreviews } = await import("../core/previews.mjs");
  srv = await startPreviews({ dir: dir + "/p", port: 0, remoteHost: TS });
});
afterAll(() => srv.close());

/** A page as published, read at its key (T1041), without the script the server puts first. */
const pageAt = async (p: string) => (await get(new URL((await get(p)).headers.location!, `http://p${p}`).pathname)).text.replace(/<script>[^]*?<\/script>/, "");

describe("ringmaster previews", () => {
  it("serves a preview's files, its index for the folder, and a relative redirect for a folder without its slash", async () => {
    expect(await pageAt("/phone/")).toBe("<p>phone</p>");
    const js = await get("/phone/assets/a.js");
    expect(js.text).toBe("1");
    expect(js.headers["content-type"]).toBe("text/javascript");
    const r = await get("/phone");
    expect(r.status).toBe(301);
    expect(r.headers.location).toBe("phone/"); // relative: the browser sees this under /preview/
    expect((await get("/phone/", TS)).status).toBe(302);
    expect((await get("/phone/assets/a.js", TS + ":443", "HEAD")).status).toBe(200);
  });

  it("lists nothing, and serves nothing outside the folder, no dotfiles, no other host, no writes", async () => {
    expect((await get("/")).status).toBe(404); // the folder of previews: no listing
    expect((await get("/empty/")).status).toBe(404);
    expect((await get("/phone/.env")).status).toBe(404);
    expect((await get("/phone/link.txt")).status).toBe(404);
    expect((await get("/phone/../../outside.txt")).status).toBe(404);
    expect((await get("/phone/%2e%2e/%2e%2e/outside.txt")).status).toBe(404);
    expect((await get("/%zz")).status).toBe(400);
    expect((await get("/phone/", "evil.example")).status).toBe(421);
    expect((await get("/phone/", "other.example-tail.ts.net")).status).toBe(421);
    expect((await get("/phone/index.html", undefined, "POST")).status).toBe(405);
  });
});

// T297: `ringmaster previews publish <name> <folder>` puts a study page in the previews folder and prints its address.
describe("ringmaster previews publish", () => {
  const study = (files: Record<string, string>) => {
    const f = fs.mkdtempSync(path.join(os.tmpdir(), "study-"));
    for (const [k, v] of Object.entries(files)) put(`${f}/${k}`, v);
    return f;
  };
  const run = (...args: string[]) => spawnSync("node", [path.resolve(__dirname, "../core/previews.mjs"), "publish", ...args],
    { encoding: "utf8", env: { ...process.env, RINGMASTER_CONFIG: dir + "/machine.json" } });

  it("prints the tailnet address, or localhost with no remoteHost, and the server answers it", async () => {
    const { publishPreview, previewOf } = await import("../core/previews.mjs");
    const url = publishPreview("t297-study", study({ "index.html": "<h1>study</h1>", "img/a.png": "png" }), { dir: dir + "/p", remoteHost: TS, port: srv.port });
    expect(url).toBe(`https://${TS}/preview/t297-study/`);
    expect(previewOf(url, { remoteHost: TS, port: srv.port })).toBe("t297-study");
    expect(await pageAt("/t297-study/")).toBe("<h1>study</h1>");
    expect((await get("/t297-study/img/a.png")).text).toBe("png");
    expect(publishPreview("t297-local", study({ "index.html": "x" }), { dir: dir + "/p", remoteHost: "", port: 4790 })).toBe("http://localhost:4790/t297-local/");
  });

  it("the command prints the address from the machine config", () => {
    fs.writeFileSync(dir + "/machine.json", JSON.stringify({ previewsDir: dir + "/p", remoteHost: TS }));
    const r = run("cli-study", study({ "index.html": "cli" }));
    expect(r.status).toBe(0);
    expect(r.stdout.trim()).toBe(`https://${TS}/preview/cli-study/`);
    expect(fs.readFileSync(dir + "/p/cli-study/index.html", "utf8")).toBe("cli");
    expect(run("only-a-name").status).toBe(2);
  });

  it("refuses a folder without index.html, and a name with .. or /", async () => {
    const { publishPreview } = await import("../core/previews.mjs");
    const opts = { dir: dir + "/p", remoteHost: TS };
    expect(() => publishPreview("no-index", study({ "page.html": "x" }), opts)).toThrow(/no index\.html/);
    expect(fs.existsSync(dir + "/p/no-index")).toBe(false);
    const ok = study({ "index.html": "x" });
    for (const name of ["..", "a/b", "../escape", "a..b", ".hidden", "", "a\\b"]) expect(() => publishPreview(name, ok, opts)).toThrow(/name/);
    expect(fs.existsSync(dir + "/escape")).toBe(false);
    fs.writeFileSync(dir + "/machine.json", JSON.stringify({ previewsDir: dir + "/p", remoteHost: TS }));
    const r = run("../escape", ok);
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/isn't a preview name/);
  });

  it("republishing a name replaces it whole, and links and dotfiles aren't copied", async () => {
    const { publishPreview, published } = await import("../core/previews.mjs");
    const opts = { dir: dir + "/p", remoteHost: TS };
    publishPreview("again", study({ "index.html": "one", "old.txt": "gone" }), opts);
    const two = study({ "index.html": "two", ".env": "SECRET=1" });
    fs.symlinkSync(dir + "/outside.txt", two + "/link.txt");
    publishPreview("again", two, opts);
    expect(await pageAt("/again/")).toBe("two");
    expect(fs.existsSync(dir + "/p/again/old.txt")).toBe(false);
    expect(fs.existsSync(dir + "/p/again/.env")).toBe(false);
    expect(fs.existsSync(dir + "/p/again/link.txt")).toBe(false);
    expect(fs.readdirSync(dir + "/p").filter(f => f.startsWith(".") && f !== ".studies.json")).toEqual([]);
    expect(published("again", dir + "/p")).toBe(true);
    expect(published("empty", dir + "/p")).toBe(false); // a folder without index.html
    expect(published("nothing-here", dir + "/p")).toBe(false);
  });
});

// T399: the studies index (the Studies list and the asker's prompt) and the publish manifest it reads.
describe("the studies index", () => {
  const page = (root: string, name: string, files: Record<string, string>, mtime?: Date) => {
    for (const [k, v] of Object.entries(files)) put(`${root}/${name}/${k}`, v);
    if (mtime) fs.utimesSync(`${root}/${name}/index.html`, mtime, mtime);
  };

  it("lists the pages newest first, titled from <title> or the name, and leaves out built apps and folders without index.html", async () => {
    const { studiesIndex } = await import("../core/previews.mjs");
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "studies-"));
    page(root, "old-study", { "index.html": "<html><head><title> Old &amp; plain\n study </title></head>" }, new Date("2026-11-01T10:00:00Z"));
    page(root, "new-study", { "index.html": "<h1>no title</h1>" }, new Date("2026-11-20T10:00:00Z"));
    page(root, "board-build", { "index.html": "<title>Board</title>", "manifest.webmanifest": "{}" }, new Date("2026-11-25T10:00:00Z"));
    page(root, "site-build", { "index.html": "<title>Site</title>", "_next/x.js": "1" }, new Date("2026-11-26T10:00:00Z"));
    page(root, "pictures", { "a.png": "png" });
    put(root + "/.studies.json", "{}");
    const list = studiesIndex({ dir: root, remoteHost: TS, port: 4790 });
    expect(list.map(s => [s.name, s.title])).toEqual([["new-study", "new-study"], ["old-study", "Old & plain study"]]);
    expect(list[1]).toEqual({ name: "old-study", title: "Old & plain study", at: "2026-11-01T10:00:00.000Z", path: `${root}/old-study/index.html`, url: `https://${TS}/preview/old-study/` });
  });

  it("a page publish recorded lists with its project, card and date; a built app stays out even recorded (merge publishes site); a study look brings one back", async () => {
    const { studiesIndex, recordPublish } = await import("../core/previews.mjs");
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "studies-"));
    page(root, "recorded-app", { "index.html": "<title>Board</title>", "manifest.webmanifest": "{}" }, new Date("2026-11-02T10:00:00Z"));
    page(root, "site", { "index.html": "<title>Site</title>", "_next/x.js": "1" }, new Date("2026-11-05T10:00:00Z"));
    page(root, "looked-app", { "index.html": "<title>Board</title>", "_next/x": "1" }, new Date("2026-11-03T10:00:00Z"));
    page(root, "plain", { "index.html": "<title>Plain</title>" }, new Date("2026-11-04T10:00:00Z"));
    page(root, "recorded-study", { "index.html": "<title>Compared</title>" }, new Date("2026-11-01T10:00:00Z"));
    recordPublish("recorded-app", { project: "ringmaster", card: "T399", at: "2026-11-30T09:00:00.000Z", dir: root });
    recordPublish("site", { project: "ringmaster", at: "2026-11-30T10:00:00.000Z", dir: root });
    recordPublish("recorded-study", { project: "ringmaster", card: "T399", at: "2026-11-29T09:00:00.000Z", dir: root });
    const looks = [{ id: "L1", title: "The plan, compared", study: true, link: `https://${TS}/preview/looked-app/` }, { id: "L2", title: "not a study", link: `https://${TS}/preview/plain/` }];
    const list = studiesIndex({ dir: root, looks, remoteHost: TS, port: 4790 });
    expect(list.map(s => s.name)).toEqual(["recorded-study", "plain", "looked-app"]);
    expect(list[0]).toMatchObject({ title: "Compared", project: "ringmaster", card: "T399", at: "2026-11-29T09:00:00.000Z" });
    expect(list[1].title).toBe("Plain");
    expect(list[2].title).toBe("The plan, compared");
    expect(list[2].project).toBeUndefined();
  });

  it("a playable study stays listed between its rounds (T1026): its record says study, or it has rounds kept", async () => {
    const { studiesIndex, recordPublish } = await import("../core/previews.mjs");
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "studies-"));
    for (const n of ["t5-kettles", "t6-lids", "t7-build"]) page(root, n, { "index.html": `<title>${n}</title>`, "_next/x.js": "1", ...(n === "t6-lids" ? { ".rounds": "" } : {}) }, new Date("2026-11-02T10:00:00Z"));
    recordPublish("t5-kettles", { project: "ringmaster", card: "T5", study: true, at: "2026-11-30T09:00:00.000Z", dir: root });
    recordPublish("t6-lids", { project: "ringmaster", at: "2026-11-29T09:00:00.000Z", dir: root });
    recordPublish("t7-build", { project: "ringmaster", card: "T7", at: "2026-11-28T09:00:00.000Z", dir: root });
    expect(studiesIndex({ dir: root, project: "ringmaster", remoteHost: TS, port: 4790 }).map(s => [s.name, s.card])).toEqual([["t5-kettles", "T5"], ["t6-lids", undefined]]);
  });

  it("a playable study the designer has answered stays listed (T1026): by its outcome or its mark, never a merge's site", async () => {
    const { studiesIndex, recordPublish } = await import("../core/previews.mjs"), { answeredStudies } = await import("../core/board/state.mjs");
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "studies-"));
    for (const n of ["t5-kettles", "t6-lids", "t7-spouts", "site"]) {
      page(root, n, { "index.html": `<title>${n}</title>`, "_next/x.js": "1" }, new Date("2026-11-02T10:00:00Z"));
      recordPublish(n, { project: "ringmaster", at: "2026-11-30T09:00:00.000Z", dir: root });
    }
    const known = answeredStudies({ "t5-kettles": { decided: { how: "go" } } }, { "study:t6-lids": { verdict: { how: "park" } }, Q1: { verdict: { study: "t7-spouts" } }, Q2: null });
    expect(studiesIndex({ dir: root, project: "ringmaster", known, remoteHost: TS, port: 4790 }).map(s => s.name).sort()).toEqual(["t5-kettles", "t6-lids", "t7-spouts"]);
    expect(studiesIndex({ dir: root, project: "ringmaster", remoteHost: TS, port: 4790 })).toEqual([]);
  });

  it("is empty with no folder, and a broken manifest is read as none", async () => {
    const { studiesIndex } = await import("../core/previews.mjs");
    expect(studiesIndex({ dir: path.join(os.tmpdir(), "no-such-previews-folder") })).toEqual([]);
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "studies-"));
    page(root, "a", { "index.html": "<title>A</title>" });
    put(root + "/.studies.json", "not json");
    expect(studiesIndex({ dir: root }).map(s => s.title)).toEqual(["A"]);
  });

  it("the server never serves the manifest", async () => {
    const { recordPublish } = await import("../core/previews.mjs");
    recordPublish("phone", { project: "x", dir: dir + "/p" });
    expect((await get("/.studies.json")).status).toBe(404);
  });

  it("`previews publish` records the project it ran in and the card given as --card", async () => {
    const f = fs.mkdtempSync(path.join(os.tmpdir(), "study-"));
    put(f + "/index.html", "<title>T</title>");
    const proj = fs.mkdtempSync(path.join(os.tmpdir(), "proj-"));
    put(proj + "/.ringmaster/config.json", JSON.stringify({ name: "sample-game" }));
    fs.writeFileSync(dir + "/machine.json", JSON.stringify({ previewsDir: dir + "/p", remoteHost: TS }));
    put(proj + "/.ringmaster/taken.json", JSON.stringify([{ id: "T12" }, { id: "T13" }]));
    const cli = (...args: string[]) => spawnSync("node", [path.resolve(__dirname, "../core/previews.mjs"), "publish", ...args],
      { encoding: "utf8", cwd: proj, env: { ...process.env, RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_PROJECT: proj } });
    const r = cli("t399-card", f, "--card", "T12");
    expect(r.status).toBe(0);
    expect(r.stdout.trim()).toBe(`https://${TS}/preview/t399-card/`);
    const r2 = cli("--card", "T13", "t399-front", f);
    expect(r2.status).toBe(0);
    const m = JSON.parse(fs.readFileSync(dir + "/p/.studies.json", "utf8"));
    expect(m["t399-card"]).toMatchObject({ project: "sample-game", card: "T12" });
    expect(m["t399-front"]).toMatchObject({ project: "sample-game", card: "T13" });
    expect(Number.isNaN(Date.parse(m["t399-card"].at))).toBe(false);
    expect(cli("t399-bad", f, "--card").status).toBe(2);
    expect(cli("t399-bad", f, "--card", "../x").status).toBe(2);
  });
});
