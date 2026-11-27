// A minimal WebSocket server side (RFC 6455) for the board's live push: the handshake, text frames out, and a client's
// close and ping in. Nothing the board needs comes from the page over the socket (actions are POSTs), so incoming data
// frames are read and ignored.
import crypto from "node:crypto";

const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

/** Accepts an upgrade request; returns { send(text), close(), onClose(fn) }, or null when it isn't a WebSocket. */
export function accept(req, socket) {
  const key = req.headers["sec-websocket-key"];
  if (!key || String(req.headers.upgrade).toLowerCase() !== "websocket") return null;
  const acceptKey = crypto.createHash("sha1").update(key + GUID).digest("base64");
  socket.write(["HTTP/1.1 101 Switching Protocols", "Upgrade: websocket", "Connection: Upgrade", `Sec-WebSocket-Accept: ${acceptKey}`, "", ""].join("\r\n"));
  socket.setNoDelay(true);
  const closers = [];
  let open = true;
  const frame = (op, payload) => {
    const n = payload.length;
    const head = n < 126 ? Buffer.from([0x80 | op, n]) : n < 65536 ? Buffer.from([0x80 | op, 126, n >> 8, n & 255]) : Buffer.concat([Buffer.from([0x80 | op, 127]), (() => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(n)); return b; })()]);
    return Buffer.concat([head, payload]);
  };
  const end = () => { if (!open) return; open = false; for (const f of closers) f(); socket.destroy(); };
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
      if (op === 8) { try { socket.write(frame(8, Buffer.alloc(0))); } catch {} end(); return; }
      if (op === 9) { try { socket.write(frame(10, data)); } catch {} }
    }
  });
  socket.on("close", end);
  socket.on("error", end);
  return {
    send: (text) => { if (open) try { socket.write(frame(1, Buffer.from(text))); } catch { end(); } },
    close: () => { if (open) { try { socket.write(frame(8, Buffer.alloc(0))); } catch {} end(); } },
    onClose: (f) => closers.push(f),
  };
}
