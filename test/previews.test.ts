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

describe("ringmaster previews", () => {
  it("serves a preview's files, its index for the folder, and a relative redirect for a folder without its slash", async () => {
    expect((await get("/phone/")).text).toBe("<p>phone</p>");
    const js = await get("/phone/assets/a.js");
    expect(js.text).toBe("1");
    expect(js.headers["content-type"]).toBe("text/javascript");
    const r = await get("/phone");
    expect(r.status).toBe(301);
    expect(r.headers.location).toBe("phone/"); // relative: the browser sees this under /preview/
    expect((await get("/phone/", TS)).status).toBe(200);
    expect((await get("/phone/", TS + ":443", "HEAD")).status).toBe(200);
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
    expect((await get("/t297-study/")).text).toBe("<h1>study</h1>");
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
    expect((await get("/again/")).text).toBe("two");
    expect(fs.existsSync(dir + "/p/again/old.txt")).toBe(false);
    expect(fs.existsSync(dir + "/p/again/.env")).toBe(false);
    expect(fs.existsSync(dir + "/p/again/link.txt")).toBe(false);
    expect(fs.readdirSync(dir + "/p").filter(f => f.startsWith("."))).toEqual([]);
    expect(published("again", dir + "/p")).toBe(true);
    expect(published("empty", dir + "/p")).toBe(false); // a folder without index.html
    expect(published("nothing-here", dir + "/p")).toBe(false);
  });
});
