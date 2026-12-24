// A minimal WebSocket server side (RFC 6455) for the board's live push: the handshake, text frames out, and a client's
// close and ping in. Nothing the board needs comes from the page over the socket (actions are POSTs), so incoming data
// frames are read and ignored.
import crypto from "node:crypto";

const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

/** Why a page let its socket go (T908), by the close code it sends (board/src/connection.ts CLOSED). Only these are told
 *  apart: the text beside a code is the page's own words, and is never read. */
const PAGE_CLOSED = { 4001: "the page heard nothing for 8 s", 4002: "the page's browser went offline", 4003: "the page woke and connected afresh" };

/** Accepts an upgrade request; returns { send(text), close(), onClose(fn) }, or null when it isn't a WebSocket. `fn` gets
 *  { why, age, unsent }: why it closed, how long it was open in ms, and the bytes written that never left this process. */
export function accept(req, socket) {
  const key = req.headers["sec-websocket-key"];
  if (!key || String(req.headers.upgrade).toLowerCase() !== "websocket") return null;
  const acceptKey = crypto.createHash("sha1").update(key + GUID).digest("base64");
  socket.write(["HTTP/1.1 101 Switching Protocols", "Upgrade: websocket", "Connection: Upgrade", `Sec-WebSocket-Accept: ${acceptKey}`, "", ""].join("\r\n"));
  socket.setNoDelay(true);
  const closers = [], opened = performance.now();
  let open = true, unsent = 0;
  const frame = (op, payload) => {
    const n = payload.length;
    const head = n < 126 ? Buffer.from([0x80 | op, n]) : n < 65536 ? Buffer.from([0x80 | op, 126, n >> 8, n & 255]) : Buffer.concat([Buffer.from([0x80 | op, 127]), (() => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(n)); return b; })()]);
    return Buffer.concat([head, payload]);
  };
  const write = (b) => { unsent += b.length; socket.write(b, (e) => { if (!e) unsent -= b.length; }); };
  const end = (why) => { if (!open) return; open = false; const how = { why, age: performance.now() - opened, unsent }; for (const f of closers) f(how); socket.destroy(); };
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
    send: (text) => { if (open) try { write(frame(1, Buffer.from(text))); } catch { end("a send failed"); } },
    close: () => { if (open) { try { socket.write(frame(8, Buffer.alloc(0))); } catch {} end("the server is closing"); } },
    onClose: (f) => closers.push(f),
  };
}
