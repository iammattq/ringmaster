#!/usr/bin/env node
// `ringmaster previews` (D231): built previews for the designer's phone, served from one folder on localhost and
// reached over the tailnet behind `tailscale serve --set-path /preview` (which strips /preview before it proxies).
//   folder  machine config `previewsDir`, default ~/.local/share/ringmaster-previews (one subfolder per preview)
//   port    machine config `previewsPort`, default 4790; bound to 127.0.0.1 only
// It serves files under that folder and nothing else: no directory listings (a folder without index.html is a 404),
// no dotfiles, no path that leads out of the folder (through .. or a link), GET and HEAD only. Host must be loopback
// or the machine config's `remoteHost` (the tailnet name), as the board's rule.
//
//   ringmaster previews publish <name> <folder>   (T297) copies a study page's folder (it must hold index.html) into the
//        previews folder as <name>, replacing what was there, and prints its address: https://<remoteHost>/preview/<name>/,
//        or http://localhost:<port>/<name>/ when there's no remoteHost. A name is letters, digits, . _ - (no .., no /,
//        not starting with a dot). Links and dotfiles in the folder aren't copied (the server wouldn't serve them).
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { MACHINE } from "./paths.mjs";
import { isMain } from "./queue-lib.mjs";

const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json",
  ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif", ".avif": "image/avif", ".ico": "image/x-icon",
  ".woff": "font/woff", ".woff2": "font/woff2", ".mp4": "video/mp4", ".webm": "video/webm", ".mp3": "audio/mpeg", ".ogg": "audio/ogg", ".wav": "audio/wav",
  ".webmanifest": "application/manifest+json", ".txt": "text/plain; charset=utf-8", ".wasm": "application/wasm",
};

/** The previews folder, port and tailnet name from the machine config. */
export const previewsDir = () => MACHINE.previewsDir || path.join(os.homedir(), ".local/share/ringmaster-previews");
export const previewsPort = () => Number(MACHINE.previewsPort || 4790);
const tailnetName = (h) => (/^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(h ?? "") ? h.toLowerCase() : "");

/** Why `name` can't be a preview's name, or "": letters, digits, . _ -, not starting with a dot (so no .. and no /). */
export function nameProblem(name) {
  if (typeof name !== "string" || !name) return "a preview needs a name";
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name) || name.includes("..")) return `${JSON.stringify(name)} isn't a preview name: letters, digits, . _ - only, starting with a letter or digit, no ..`;
  return "";
}

/** A preview's address: on the tailnet when the machine has a remoteHost (it opens on the laptop and the phone), else
 *  on localhost. */
export function previewUrl(name, { remoteHost = MACHINE.remoteHost ?? "", port = previewsPort() } = {}) {
  const remote = tailnetName(remoteHost);
  return remote ? `https://${remote}/preview/${name}/` : `http://localhost:${port}/${name}/`;
}

/** The preview a URL names (one previewUrl makes, on this machine's remoteHost or localhost), or "". */
export function previewOf(url, { remoteHost = MACHINE.remoteHost ?? "", port = previewsPort() } = {}) {
  let u;
  try { u = new URL(String(url)); } catch { return ""; }
  const remote = tailnetName(remoteHost);
  const m = u.protocol === "https:" && remote && u.host.toLowerCase() === remote ? u.pathname.match(/^\/preview\/([^/]+)\/(index\.html)?$/)
    : u.protocol === "http:" && ["localhost", "127.0.0.1"].includes(u.hostname) && Number(u.port) === port ? u.pathname.match(/^\/([^/]+)\/(index\.html)?$/) : null;
  return m && !nameProblem(m[1]) ? m[1] : "";
}

/** Whether preview `name` is up: its index.html is a file inside the previews folder (what the server answers). */
export function published(name, dir = previewsDir()) {
  if (nameProblem(name)) return false;
  try {
    const root = fs.realpathSync(dir), index = fs.realpathSync(path.join(root, name, "index.html"));
    return index.startsWith(root + path.sep) && fs.statSync(index).isFile();
  } catch { return false; }
}

/**
 * Copies `folder` into the previews folder as `name` (T297), replacing an earlier one whole; returns its URL. Throws
 * naming why not: a bad name, no index.html in the folder, or a folder that holds the previews folder. Links and dotfiles
 * aren't copied; the new copy goes in beside under a dot name (never served) and is renamed into place.
 */
export function publishPreview(name, folder, { dir = previewsDir(), remoteHost = MACHINE.remoteHost ?? "", port = previewsPort() } = {}) {
  const bad = nameProblem(name);
  if (bad) throw new Error(bad);
  let src;
  try { src = fs.realpathSync(folder); } catch { throw new Error(`no folder at ${folder}`); }
  if (!fs.statSync(src).isDirectory()) throw new Error(`${folder} isn't a folder`);
  const index = path.join(src, "index.html");
  if (!fs.existsSync(index) || fs.lstatSync(index).isSymbolicLink() || !fs.statSync(index).isFile()) throw new Error(`${folder} has no index.html: a study page's folder holds its page as index.html`);
  fs.mkdirSync(dir, { recursive: true });
  const root = fs.realpathSync(dir);
  if (root === src || root.startsWith(src + path.sep)) throw new Error(`${folder} holds the previews folder itself`);
  const dest = path.join(root, name), tmp = path.join(root, `.${name}.new-${process.pid}`), old = path.join(root, `.${name}.old-${process.pid}`);
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.cpSync(src, tmp, { recursive: true, filter: (f) => f === src || (!path.basename(f).startsWith(".") && !fs.lstatSync(f).isSymbolicLink()) });
  const had = fs.existsSync(dest);
  if (had) fs.renameSync(dest, old);
  fs.renameSync(tmp, dest);
  if (had) fs.rmSync(old, { recursive: true, force: true });
  return previewUrl(name, { remoteHost, port });
}

/** Starts it; resolves { port, close() } once it listens. */
export function startPreviews({ dir = previewsDir(), port = previewsPort(), remoteHost = MACHINE.remoteHost ?? "" } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  const root = fs.realpathSync(dir);
  const remote = tailnetName(remoteHost);
  let actual = port;
  const hostOk = (h) => {
    h = String(h ?? "").toLowerCase();
    return h === `127.0.0.1:${actual}` || h === `localhost:${actual}` || (!!remote && (h === remote || h === `${remote}:443`));
  };
  const no = (res, code) => { res.writeHead(code, { "content-type": "text/plain; charset=utf-8" }); res.end(code === 404 ? "not found" : code === 421 ? "wrong host" : "no"); };

  const server = http.createServer((req, res) => {
    try {
      if (!hostOk(req.headers.host)) return no(res, 421);
      if (req.method !== "GET" && req.method !== "HEAD") return no(res, 405);
      const url = new URL(req.url ?? "/", "http://previews");
      let rel;
      try { rel = decodeURIComponent(url.pathname); } catch { return no(res, 400); }
      const parts = rel.split("/").filter(Boolean);
      if (parts.some(p => p === ".." || p.startsWith(".") || p.includes("\\") || p.includes("\0"))) return no(res, 404);
      let file = path.join(root, ...parts);
      let real;
      try { real = fs.realpathSync(file); } catch { return no(res, 404); }
      if (real !== root && !real.startsWith(root + path.sep)) return no(res, 404);
      let st = fs.statSync(real);
      if (st.isDirectory()) {
        // a folder: its index.html, with a trailing slash so the page's relative paths resolve (a relative redirect,
        // because the browser sees this under /preview/)
        if (!url.pathname.endsWith("/")) { res.writeHead(301, { location: `${parts.at(-1) ?? "."}/${url.search}` }); res.end(); return; }
        try { real = fs.realpathSync(path.join(real, "index.html")); } catch { return no(res, 404); }
        if (!real.startsWith(root + path.sep)) return no(res, 404);
        st = fs.statSync(real);
      }
      if (!st.isFile()) return no(res, 404);
      const type = TYPES[path.extname(real).toLowerCase()] ?? "application/octet-stream";
      res.writeHead(200, { "content-type": type, "content-length": st.size, "x-content-type-options": "nosniff", "cache-control": type.startsWith("text/html") ? "no-cache" : "max-age=300" });
      if (req.method === "HEAD") { res.end(); return; }
      fs.createReadStream(real).pipe(res);
    } catch {
      if (!res.headersSent) no(res, 400); else res.destroy();
    }
  });
  return new Promise((resolve, reject) => {
    server.on("error", reject);
    server.listen(port, "127.0.0.1", () => {
      actual = server.address().port;
      resolve({ port: actual, close: () => new Promise(r => { server.close(() => r()); server.closeAllConnections?.(); }) });
    });
  });
}

if (isMain(import.meta.url) && process.argv[2] === "publish") {
  const [, , , name, folder, ...extra] = process.argv;
  if (!name || !folder || extra.length) { console.error("usage: ringmaster previews publish <name> <folder>   (the folder holds index.html)"); process.exit(2); }
  try { console.log(publishPreview(name, folder)); }
  catch (e) { console.error(`ringmaster previews publish: ${e.message}`); process.exit(1); }
} else if (isMain(import.meta.url) && process.argv.length > 2) {
  console.error("usage: ringmaster previews                         serve the previews folder (the service runs this)\n       ringmaster previews publish <name> <folder>   publish a study page and print its address");
  process.exit(2);
} else if (isMain(import.meta.url)) {
  startPreviews().then(({ port }) => console.log(`ringmaster previews: http://127.0.0.1:${port}/`))
    .catch(e => { console.error(`ringmaster previews: ${e.code === "EADDRINUSE" ? "the port is in use (is a preview server running already?)" : e.message}`); process.exit(1); });
}
