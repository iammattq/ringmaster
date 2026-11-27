// RM3: doctor's phone line, from what `tailscale serve status --json` says.
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { phoneLine, serveStatus } from "../core/phone.mjs";

const H = "laptop.example-tail.ts.net";
const served = (proxy: string, key = `${H}:443`) => ({ TCP: { 443: { HTTPS: true } }, Web: { [key]: { Handlers: { "/": { Proxy: proxy } } } } });

describe("doctor's phone line", () => {
  it("says when it isn't set up, or Tailscale can't be asked", () => {
    expect(phoneLine("", 4777, undefined)).toContain("not set up");
    expect(phoneLine(H, 4777, null)).toContain("can't ask Tailscale");
  });
  it("says the name leads to the board only when serve proxies / to its port on loopback", () => {
    expect(phoneLine(H, 4777, served("http://127.0.0.1:4777"))).toBe(`phone     https://${H} → the board (tailscale serve)`);
    expect(phoneLine(H, 4777, served("http://localhost:4777"))).toContain("→ the board");
    expect(phoneLine(H, 4777, served("http://127.0.0.1:3000"))).toContain("doesn't lead to the board on port 4777 (it serves http://127.0.0.1:3000)");
    expect(phoneLine(H, 4777, served("http://127.0.0.1:4777", "other.ts.net:443"))).toContain("doesn't lead");
    expect(phoneLine(H, 4777, {})).toContain("doesn't lead");
  });
});

describe("asking Tailscale", () => {
  it("runs the configured CLI with the configured socket (a user-space install), else null", () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), "phone-test-"));
    const cli = d + "/tailscale";
    // a stand-in CLI: answers only when given the socket first, as the real one needs to find a user-space daemon
    fs.writeFileSync(cli, `#!/bin/sh\n[ "$1" = --socket ] && [ "$2" = "${d}/ts.sock" ] && [ "$3 $4 $5" = "serve status --json" ] || exit 1\necho '{"Web":{}}'\n`, { mode: 0o755 });
    expect(serveStatus({ cli, socket: d + "/ts.sock" })).toEqual({ Web: {} });
    expect(serveStatus({ cli })).toBe(null);
    expect(serveStatus({ cli: d + "/missing" })).toBe(null);
  });
});
