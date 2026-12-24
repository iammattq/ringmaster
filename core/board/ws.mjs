// A minimal WebSocket server side (RFC 6455) for the board's live push: the handshake, text frames out, and a client's
// close and ping in. Nothing the board needs comes from the page over the socket (actions are POSTs), so incoming data
// frames are read and ignored. A message can be compressed (permessage-deflate, RFC 7692), each by itself, so one
// compressed copy goes to every page (T912).
import crypto from "node:crypto";
import zlib from "node:zlib";

const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

/** Why a page let its socket go (T908), by the close code it sends (board/src/connection.ts CLOSED). Only these are told
 *  apart: the text beside a code is the page's own words, and is never read. */
const PAGE_CLOSED = { 4001: "the page heard nothing for 8 s", 4002: "the page's browser went offline", 4003: "the page woke and connected afresh" };

/** Under this many bytes a message goes as it is: compressing it saves nothing. */
const SMALL = 1024;

const frame = (op, payload, packed = false) => {
  const n = payload.length, first = 0x80 | (packed ? 0x40 : 0) | op;
  const head = n < 126 ? Buffer.from([first, n]) : n < 65536 ? Buffer.from([first, 126, n >> 8, n & 255]) : Buffer.concat([Buffer.from([first, 127]), (() => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(n)); return b; })()]);
  return Buffer.concat([head, payload]);
};

/** A text for many pages (T912): its frame, plain or compressed, is made once, when the first page needs it so. It is the
 *  same for them all, so nothing of one page's own (its key) may be in it. */
export function message(text) {
  const bytes = Buffer.from(text);
  let plain, packed;
  return {
    size: bytes.length,
    plain: () => plain ??= frame(1, bytes),
    // the four bytes a sync flush ends with are left off, as RFC 7692 (7.2.1) says; level 1: 15 ms for 2 MB, to under a third
    packed: () => packed ??= bytes.length < SMALL ? frame(1, bytes) : frame(1, zlib.deflateRawSync(bytes, { level: 1, finishFlush: zlib.constants.Z_SYNC_FLUSH }).subarray(0, -4), true),
  };
}

/** Whether a page's offer of compression is one this side keeps to: every message by itself, with the usual window. */
const takesPacked = (offers) => String(offers ?? "").split(",").some(o => {
  const [name, ...params] = o.split(";").map(x => x.trim().toLowerCase());
  return name === "permessage-deflate" && params.every(p => /^(client_max_window_bits(="?\d+"?)?|client_no_context_takeover|server_no_context_takeover)$/.test(p));
});

/**
 * Accepts an upgrade request; returns null when it isn't a WebSocket, else:
 *   send(m)      a text, or a message() shared with other pages
 *   state(m)     a full state: behind one still being sent only the newest waits, the ones between are dropped (T912)
 *   open()       whether it still is
 *   close(), onClose(fn)   `fn` gets { why, age, unsent, states, wrote, full }: why it closed, how long it was open in ms,
 *                the bytes written that never left this process, and the states written: how many, their bytes on the
 *                wire, and their bytes uncompressed
 */
export function accept(req, socket) {
  const key = req.headers["sec-websocket-key"];
  if (!key || String(req.headers.upgrade).toLowerCase() !== "websocket") return null;
  const acceptKey = crypto.createHash("sha1").update(key + GUID).digest("base64");
  const pack = takesPacked(req.headers["sec-websocket-extensions"]);
  socket.write(["HTTP/1.1 101 Switching Protocols", "Upgrade: websocket", "Connection: Upgrade", `Sec-WebSocket-Accept: ${acceptKey}`, ...(pack ? ["Sec-WebSocket-Extensions: permessage-deflate; server_no_context_takeover"] : []), "", ""].join("\r\n"));
  socket.setNoDelay(true);
  const closers = [], opened = performance.now();
  let open = true, unsent = 0, sending = false, next = null;
  const sent = { states: 0, wrote: 0, full: 0 };
  const write = (b, then) => { unsent += b.length; socket.write(b, (e) => { if (!e) { unsent -= b.length; then?.(); } }); };
  const of = (m) => { const x = typeof m === "string" ? message(m) : m; return { b: pack ? x.packed() : x.plain(), size: x.size }; };
  const state = (m) => {
    if (!open) return;
    if (sending) { next = m; return; }
    try {
      const { b, size } = of(m);
      sending = true;
      write(b, () => { sending = false; const n = next; next = null; if (n) state(n); });
      sent.states++; sent.wrote += b.length; sent.full += size;
    } catch { end("a send failed"); }
  };
  const end = (why) => { if (!open) return; open = false; next = null; const how = { why, age: performance.now() - opened, unsent, ...sent }; for (const f of closers) f(how); socket.destroy(); };
  let buf = Buffer.alloc(0);
  socket.on("data", (d) => {
    buf = Buffer.concat([buf, d]);
    while (buf.length >= 2) {
      const op = buf[0] & 15, masked = buf[1] & 128;
      let n = buf[1] & 127, at = 2;
      if (n === 126) { if (buf.length < 4) return; n = buf.readUInt16BE(2); at = 4; }
      else if (n === 127) { if (buf.length < 10) return; n = Number(buf.readBigUInt64BE(2)); at = 10; }
      const mask = masked ? buf.subarray(at, at + 4) : null;
      at += masked ? 4 : 0;
      if (buf.length < at + n) return;
      const data = Buffer.from(buf.subarray(at, at + n));
      if (mask) for (let i = 0; i < data.length; i++) data[i] ^= mask[i % 4];
      buf = buf.subarray(at + n);
      if (op === 8) {
        const why = PAGE_CLOSED[data.length > 1 ? data.readUInt16BE(0) : 0] ?? "the page closed it";
        try { socket.write(frame(8, Buffer.alloc(0))); } catch {}
        end(why);
        return;
      }
      if (op === 9) { try { write(frame(10, data)); } catch {} }
    }
  });
  // the other side ended the connection with no close frame: heard here at once, where the socket's own close came up to
  // 6 s later (T885), once what was still to be written had failed
  socket.on("end", () => end("the connection ended"));
  socket.on("close", () => end("the connection ended"));
  socket.on("error", (e) => end(`the connection was lost${/^[A-Z_]{1,40}$/.test(e?.code ?? "") ? ` (${e.code})` : ""}`));
  return {
    send: (m) => { if (open) try { write(of(m).b); } catch { end("a send failed"); } },
    state,
    open: () => open,
    close: () => { if (open) { try { socket.write(frame(8, Buffer.alloc(0))); } catch {} end("the server is closing"); } },
    onClose: (f) => closers.push(f),
  };
}
