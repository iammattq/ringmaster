#!/usr/bin/env node
// `ringmaster previews` (D231): built previews for the designer's phone, served from one folder on localhost and
// reached over the tailnet behind `tailscale serve --set-path /preview` (which strips /preview before it proxies).
//   folder  machine config `previewsDir`, default ~/.local/share/ringmaster-previews (one subfolder per preview)
//   port    machine config `previewsPort`, default 4790; bound to 127.0.0.1 only
// It serves files under that folder and nothing else: no directory listings (a folder without index.html is a 404),
// no dotfiles, no path that leads out of the folder (through .. or a link), GET and HEAD only. Host must be loopback
// or the machine config's `remoteHost` (the tailnet name), as the board's rule.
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

/** Starts it; resolves { port, close() } once it listens. */
export function startPreviews({ dir = MACHINE.previewsDir || path.join(os.homedir(), ".local/share/ringmaster-previews"), port = Number(MACHINE.previewsPort || 4790), remoteHost = MACHINE.remoteHost ?? "" } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  const root = fs.realpathSync(dir);
  const remote = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(remoteHost) ? remoteHost.toLowerCase() : "";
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

if (isMain(import.meta.url)) {
  startPreviews().then(({ port }) => console.log(`ringmaster previews: http://127.0.0.1:${port}/`))
    .catch(e => { console.error(`ringmaster previews: ${e.code === "EADDRINUSE" ? "the port is in use (is a preview server running already?)" : e.message}`); process.exit(1); });
}
