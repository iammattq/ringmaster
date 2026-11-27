// `ringmaster previews` (core/previews.mjs): one folder on localhost, behind tailscale serve --set-path /preview.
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
