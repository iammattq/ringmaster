// The designer's key in the browser: a USB security key, or the device's own passkey. It is made here for the board's
// address (Keys.tsx), and its touch signs one thing, letting a new computer join (join/ask.ts, core/join/approved.mjs). What
// waits for a touch that doesn't come isn't sent.
import type { BoardAction, Sign, Signed } from '../../core/types';

const TOUCH_MS = 60_000;
export const toBytes = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
export const toText = (b: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** Asks for the touch: the signature to send with `a`, or what to tell the designer. */
async function touched(sign: Sign): Promise<{ signed: Signed } | { error: string }> {
  if (typeof PublicKeyCredential === 'undefined') return { error: 'This browser can’t ask for your key, so nothing was approved' };
  try {
    const got = await navigator.credentials.get({ publicKey: {
      challenge: toBytes(sign.challenge), rpId: sign.rpId, timeout: TOUCH_MS, userVerification: 'discouraged',
      allowCredentials: sign.allow.map(id => ({ type: 'public-key' as const, id: toBytes(id) })),
    } }) as PublicKeyCredential | null;
    if (!got) throw new Error();
    const r = got.response as AuthenticatorAssertionResponse;
    return { signed: { payload: sign.payload, id: toText(got.rawId), authenticatorData: toText(r.authenticatorData), clientDataJSON: toText(r.clientDataJSON), signature: toText(r.signature) } };
  } catch {
    return { error: 'Your key wasn’t touched, so nothing was approved' };
  }
}

/** Sends `a` on when the board answered 428 (it needs the designer's key, and nothing was done): signed by it.
 *  Twice at most, for a request that changed meanwhile. The last answer, or what to tell the designer. */
export async function withTouch<R extends { status: number; reply: unknown }>(a: BoardAction, r: R, send: (body: object) => Promise<R>): Promise<{ r: R } | { error: string }> {
  for (let n = 0; r.status === 428; n++) {
    const sign = (r.reply as { sign?: Sign } | null)?.sign;
    if (!sign) break;
    const got = n < 2 ? await touched(sign) : { error: 'What this approves keeps changing: look again' };
    if ('error' in got) return got;
    r = await send({ ...a, ...got });
  }
  return { r };
}

/** A key's code, worked out here from the key itself, as the server works out its own (core/board/press-touch.mjs codeOf):
 *  one swapped on its way to the laptop has another. */
export async function codeOf(k: { id: string; publicKey: string }): Promise<string> {
  const sum = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${k.id}.${k.publicKey}`)));
  return [...sum.slice(0, 8)].map(b => b.toString(16).padStart(2, '0')).join('').toUpperCase().match(/.{4}/g)!.join(' ');
}

/** Makes a passkey on this device for this address: what the board needs to know it by, or why not. */
export async function makeKey(name: string, had: string[]): Promise<{ key: { id: string; name: string; alg: number; publicKey: string } } | { error: string }> {
  if (typeof PublicKeyCredential === 'undefined') return { error: 'This browser can’t make a passkey here' };
  try {
    const made = await navigator.credentials.create({ publicKey: {
      rp: { id: location.hostname, name: 'Ringmaster board' }, user: { id: crypto.getRandomValues(new Uint8Array(16)), name, displayName: name },
      // signed by nobody and checked by nobody: root's own save is what makes a key count
      challenge: crypto.getRandomValues(new Uint8Array(32)), attestation: 'none', timeout: TOUCH_MS,
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -8 }],
      authenticatorSelection: { residentKey: 'discouraged', userVerification: 'discouraged' },
      excludeCredentials: had.map(id => ({ type: 'public-key' as const, id: toBytes(id) })),
    } }) as PublicKeyCredential | null;
    const r = made?.response as AuthenticatorAttestationResponse | undefined, pub = r?.getPublicKey();
    if (!made || !r || !pub) return { error: 'The browser didn’t give the key’s public half' };
    return { key: { id: toText(made.rawId), name, alg: r.getPublicKeyAlgorithm(), publicKey: toText(pub) } };
  } catch (e) {
    return { error: (e as { name?: string }).name === 'InvalidStateError' ? 'This key is already registered here' : 'The key wasn’t made: no touch came, or it was cancelled' };
  }
}
