// A passkey made in the test (T803): signs as a browser and a security key do, so press-sign.mjs is checked against real
// signatures. keyFile writes the root-owned file's stand-in, owned by whoever runs the tests (passed in as `owner`).
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { appMessage, challengeOf } from "../../core/press-sign.mjs";

export const ORIGIN = "http://localhost:4777";
/** Where an approved phone reaches the board: what its app's own key is for (T1013). */
export const BOARD = "https://laptop.example-tail.ts.net";
const sha = (v: crypto.BinaryLike) => crypto.createHash("sha256").update(v).digest();

export function passkey(alg: "ES256" | "EdDSA" = "ES256", origin = ORIGIN) {
  const { publicKey, privateKey } = alg === "ES256" ? crypto.generateKeyPairSync("ec", { namedCurve: "P-256" }) : crypto.generateKeyPairSync("ed25519");
  const id = crypto.randomBytes(16).toString("base64url");
  const entry = { id, name: "test key", origin, alg: alg === "ES256" ? -7 : -8, publicKey: publicKey.export({ format: "der", type: "spki" }).toString("base64url") };
  /** `over` changes what the browser would say, for a signature that must not pass. */
  const sign = (payload: string, over: { origin?: string; rpId?: string; flags?: number; type?: string; challenge?: string; crossOrigin?: boolean } = {}) => {
    const client = Buffer.from(JSON.stringify({ type: over.type ?? "webauthn.get", challenge: over.challenge ?? challengeOf(payload), origin: over.origin ?? origin, crossOrigin: over.crossOrigin ?? false }));
    const auth = Buffer.concat([sha(over.rpId ?? new URL(origin).hostname), Buffer.from([over.flags ?? 1]), Buffer.alloc(4)]);
    const signature = crypto.sign(alg === "ES256" ? "sha256" : null, Buffer.concat([auth, sha(client)]), privateKey);
    return { payload, id, authenticatorData: auth.toString("base64url"), clientDataJSON: client.toString("base64url"), signature: signature.toString("base64url") };
  };
  return { id, entry, sign };
}

/** A key as the app makes one, signing as iOS does: ES256 over the labelled text, DER. */
export function appKey(board = BOARD, curve = "P-256") {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: curve }), der = publicKey.export({ format: "der", type: "spki" });
  const id = crypto.createHash("sha256").update(der).digest("base64url"), sent = { id, name: "iPhone app", alg: -7, publicKey: der.toString("base64url") };
  const over = (bytes: Buffer) => crypto.sign("sha256", bytes, privateKey).toString("base64url");
  return { id, sent, entry: { ...sent, kind: "app", board }, privateKey, over, sign: (payload: string) => ({ payload, id, kind: "app", signature: over(appMessage(board, payload)) }) };
}

export function keyFile(dir: string, value: object | string, mode = 0o644) {
  const folder = path.join(dir, "etc-ringmaster"), file = path.join(folder, "press-keys.json");
  fs.mkdirSync(folder, { recursive: true, mode: 0o755 });
  fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value));
  fs.chmodSync(file, mode);
  return { file, owner: process.getuid!() };
}
