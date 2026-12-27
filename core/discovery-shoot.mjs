// Pictures of a discovery worker's page (T1042), run on the PC by a heavy job (core/discovery.mjs shoot sends it there with
// the page in $HEAVY_IN and gets $HEAVY_OUT back). The page is a worker's own code, so its browser reaches nothing but the
// page: its files come from a server here on one port, and every other address, this computer's own included, goes to a proxy
// that isn't there. Driven over Chromium's own pipe, so it needs no project and no package.
//   ask.json: { file, wide: [px], dark, full }     out: <width>-light.png, <width>-dark.png, said.json { errors: [text] }
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

const IN = process.env.HEAVY_IN, OUT = process.env.HEAVY_OUT, TMP = process.env.TMPDIR || os.tmpdir();
const ask = JSON.parse(fs.readFileSync(path.join(IN, "ask.json"), "utf8"));
const root = path.join(TMP, "page");
fs.mkdirSync(root, { recursive: true });
execFileSync("tar", ["-xf", path.join(IN, "page.tar"), "-C", root, "--no-same-owner", "--no-same-permissions"]);
// a link would be followed when served
const plain = (dir) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) plain(p); else if (!e.isFile()) fs.rmSync(p, { force: true }); } };
plain(root);

function chrome() {
  const ls = (d) => { try { return fs.readdirSync(d); } catch { return []; } };
  const own = path.join(os.homedir(), ".cache/ms-playwright"), num = (n) => Number(n.match(/(\d+)$/)?.[1] ?? 0);
  const kept = ls(own).filter(n => /^chromium-\d+$/.test(n)).sort((a, b) => num(b) - num(a)).flatMap(n => ls(path.join(own, n)).map(d => path.join(own, n, d, "chrome")));
  const found = [...kept, ...String(process.env.PATH).split(":").flatMap(d => ["google-chrome-stable", "google-chrome", "chromium", "chromium-browser"].map(n => path.join(d, n)))].find(f => fs.existsSync(f));
  if (!found) { console.error("no Chromium on this computer"); process.exit(3); }
  return found;
}
const TYPES = { html: "text/html", js: "text/javascript", mjs: "text/javascript", css: "text/css", svg: "image/svg+xml", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", json: "application/json", woff2: "font/woff2", woff: "font/woff", ttf: "font/ttf", mp4: "video/mp4", webm: "video/webm" };
const server = http.createServer((req, res) => {
  let at = ""; try { at = path.join(root, path.normalize(decodeURIComponent(new URL(req.url, "http://x").pathname))); } catch {}
  if (at.endsWith("/")) at += "index.html";
  if (!at.startsWith(root + path.sep) || !fs.statSync(at, { throwIfNoEntry: false })?.isFile()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "content-type": `${TYPES[path.extname(at).slice(1).toLowerCase()] ?? "application/octet-stream"}; charset=utf-8`, "cache-control": "no-store" });
  fs.createReadStream(at).pipe(res);
});
await new Promise(ok => server.listen(0, "127.0.0.1", ok));
const port = server.address().port;

const child = spawn(chrome(), ["--headless=new", "--remote-debugging-pipe", "--no-first-run", "--no-default-browser-check", "--disable-background-networking", "--disable-extensions", "--disable-sync", "--hide-scrollbars",
  `--user-data-dir=${path.join(TMP, "profile")}`, "--proxy-server=http://127.0.0.1:1", `--proxy-bypass-list=<-loopback>;127.0.0.1:${port}`, "--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1", "--force-webrtc-ip-handling-policy=disable_non_proxied_udp", "about:blank"],
{ stdio: ["ignore", "ignore", "inherit", "pipe", "pipe"] });
const end = (code) => { try { child.kill("SIGKILL"); } catch {} process.exit(code); };
child.on("exit", (c, s) => { console.error(`Chromium ended (${s ?? c})`); process.exit(4); });
const waits = new Map(), hears = new Set();
let seq = 0, rest = "";
child.stdio[4].setEncoding("utf8").on("data", t => {
  const parts = (rest + t).split("\0"); rest = parts.pop();
  for (const m of parts.map(x => JSON.parse(x))) if (m.id) { const w = waits.get(m.id); waits.delete(m.id); if (m.error) w?.no(new Error(m.error.message)); else w?.ok(m.result); } else for (const h of hears) h(m);
});
const send = (method, params = {}, sessionId) => new Promise((ok, no) => { const id = ++seq; waits.set(id, { ok, no }); child.stdio[3].write(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }) + "\0"); });
const sleep = (ms) => new Promise(ok => setTimeout(ok, ms));
setTimeout(() => { console.error("the pictures took too long"); end(5); }, 180_000);

const errors = new Set();
hears.add(m => {
  if (m.method === "Runtime.exceptionThrown") errors.add(String(m.params.exceptionDetails?.exception?.description ?? m.params.exceptionDetails?.text ?? "").split("\n")[0].slice(0, 300));
  if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") errors.add(m.params.args.map(a => a.value ?? a.description ?? "").join(" ").slice(0, 300));
  if (m.method === "Network.loadingFailed" && !m.params.canceled) errors.add(`not loaded (${m.params.errorText}): this browser reaches only the page's own files`);
});
try {
  for (const width of ask.wide) for (const theme of ask.dark ? ["light", "dark"] : ["light"]) {
    const { targetId } = await send("Target.createTarget", { url: "about:blank" }), { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
    const s = (m, p) => send(m, p, sessionId), height = width < 600 ? 844 : 900;
    await s("Page.enable"); await s("Runtime.enable"); await s("Network.enable");
    await s("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 600 });
    await s("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: theme }] });
    const loaded = new Promise(ok => { const h = m => { if (m.sessionId === sessionId && m.method === "Page.loadEventFired") { hears.delete(h); ok(); } }; hears.add(h); });
    await s("Page.navigate", { url: `http://127.0.0.1:${port}/${ask.file.split("/").map(encodeURIComponent).join("/")}` });
    await Promise.race([loaded, sleep(15_000)]);
    await sleep(1200);
    const size = ask.full ? (await s("Page.getLayoutMetrics")).cssContentSize : null;
    const { data } = await s("Page.captureScreenshot", { format: "png", ...(size ? { captureBeyondViewport: true, clip: { x: 0, y: 0, width, height: Math.min(Math.ceil(size.height), 6000), scale: 1 } } : {}) });
    fs.writeFileSync(path.join(OUT, `${width}-${theme}.png`), Buffer.from(data, "base64"));
    await send("Target.closeTarget", { targetId });
  }
  fs.writeFileSync(path.join(OUT, "said.json"), JSON.stringify({ errors: [...errors].slice(0, 20) }));
  console.log("pictures taken");
  end(0);
} catch (e) { console.error(String(e.message ?? e)); end(1); }
