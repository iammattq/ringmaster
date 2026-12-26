// The phone's notifications (T59, D341): Web Push, sent by the board server with the `web-push` package (no account:
// the browser's own push service takes it). The server's VAPID keys are made once, into the machine's state
// (<state root>/.push/vapid.json, never in a repo); the board's pages subscribe through /api/push/subscribe and those
// subscriptions are kept beside the keys. A subscription the push service says is gone (404, 410) is dropped.
import os from "node:os";
import path from "node:path";
import { readJson, writeState } from "../queue-lib.mjs";
import { SILENCES } from "./notify.mjs";

/** The machine's push folder: one for the whole board, whichever project a page shows. */
export const pushDir = () => `${process.env.RINGMASTER_STATE_ROOT || os.homedir() + "/.local/state/ringmaster"}/.push`;
/** The most subscriptions kept: the newest win. */
export const MAX_SUBS = 20;

const keysFile = (dir) => dir + "/vapid.json";
const subsFile = (dir) => dir + "/subscriptions.json";
// the keys are a secret: the folder and the files are the user's alone, and never written through a link (T932)
const save = (file, v) => writeState(path.dirname(file), path.basename(file), v, { mode: 0o600, dirMode: 0o700 });

/** The server's VAPID keys ({ publicKey, privateKey }, base64url): read, or made once with `generate`. */
export function vapidKeys(dir, generate) {
  const k = readJson(keysFile(dir), null);
  if (typeof k?.publicKey === "string" && typeof k?.privateKey === "string") return k;
  const made = generate();
  save(keysFile(dir), { publicKey: made.publicKey, privateKey: made.privateKey, at: new Date().toISOString() });
  return { publicKey: made.publicKey, privateKey: made.privateKey };
}

/** The subscriptions kept, each { endpoint, keys: { p256dh, auth }, at, device? }: `device` the approved phone it was made
 *  on (T957, devices.mjs), none for one made on localhost or before phones were approved. */
export function subscriptions(dir) {
  const l = readJson(subsFile(dir), []);
  return Array.isArray(l) ? l.filter(valid) : [];
}

/** A browser's PushSubscription (its toJSON()) the server can send to: an https endpoint and both keys. */
function valid(s) {
  const b64 = (v) => typeof v === "string" && /^[A-Za-z0-9_-]+=*$/.test(v) && v.length <= 200;
  try { return new URL(s.endpoint).protocol === "https:" && s.endpoint.length <= 2000 && b64(s.keys?.p256dh) && b64(s.keys?.auth); } catch { return false; }
}

/** What a page is told when the subscriptions can't be written. The reason, which names folders, goes to the log alone. */
function notSaved(what, e) { console.error(`board: a push subscription wasn't ${what}: ${e.message}`); return `the board couldn't save that (${e.code ?? "refused"}): its log says why`; }

/** Keeps a subscription (one per endpoint), made on `device` when that's an approved phone. Returns "" or why not. */
export function subscribe(dir, sub, device) {
  if (!valid(sub)) return "not a push subscription";
  const s = { endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth }, at: new Date().toISOString(), ...(device ? { device } : {}) };
  try { save(subsFile(dir), [...subscriptions(dir).filter(x => x.endpoint !== s.endpoint), s].slice(-MAX_SUBS)); }
  catch (e) { return notSaved("kept", e); }
  return "";
}

/** Drops the subscription at `endpoint` (when there is one). Returns "" or why not. Never throws: nothing around it in the server catches. */
export function unsubscribe(dir, endpoint) {
  const l = subscriptions(dir);
  if (!l.some(x => x.endpoint === endpoint)) return "";
  try { save(subsFile(dir), l.filter(x => x.endpoint !== endpoint)); }
  catch (e) { return notSaved("dropped", e); }
  return "";
}

/** T957: a phone was approved again, as `device`: the subscriptions of `was`, the device it was before, are its own from now
 *  on. Returns "" or why not. */
export function giveTo(dir, device, was) {
  const l = subscriptions(dir);
  if (!l.some(x => x.device === was)) return "";
  try { save(subsFile(dir), l.map(x => (x.device === was ? { ...x, device } : x))); }
  catch (e) { return notSaved("kept", e); }
  return "";
}

/** T957: a removed device gets no more notifications. Returns "" or why not. */
export function unsubscribeDevice(dir, device) {
  const l = subscriptions(dir);
  if (!l.some(x => x.device === device)) return "";
  try { save(subsFile(dir), l.filter(x => x.device !== device)); }
  catch (e) { return notSaved("dropped", e); }
  return "";
}

/** The VAPID subject: the board's tailnet address (Apple's push service refuses a localhost one), else a placeholder. */
export const subjectFor = (remote) => (remote ? `https://${remote}` : "mailto:ringmaster@example.com");

/**
 * What a push carries to the service worker (board/public/sw.js): the words, where a tap opens, its tag; a repeat alert
 * (T187) its project and key, `renotify` (the same tag alerts again rather than replacing the last quietly), and its
 * Silence actions (Chrome and Android show them, as many as the browser allows; iOS shows none: a tap opens the card,
 * whose Silence is in its dialog).
 */
export function payload(n) {
  return {
    title: n.title, body: n.body, url: n.path, tag: `${n.project}:${n.id}`,
    ...(n.key ? { project: n.project, key: n.key, renotify: true, actions: Object.entries(SILENCES).map(([k, title]) => ({ action: `silence-${k}`, title })) } : {}),
  };
}

/**
 * The board's push channel. `lib` is the web-push module (or a fake): { generateVAPIDKeys, sendNotification }.
 * Returns { key, send(n, wants) }: `key` the public key a page subscribes with; `send` pushes to every subscription whose
 * device `wants` it (T1006: not one whose notifications come from the app on the same phone) and resolves once all have answered.
 * @param {{ dir?: string, lib: any, subject: string }} o
 */
export function pushChannel({ dir = pushDir(), lib, subject }) {
  const keys = vapidKeys(dir, () => lib.generateVAPIDKeys());
  const opts = { vapidDetails: { subject, publicKey: keys.publicKey, privateKey: keys.privateKey }, TTL: 24 * 60 * 60, urgency: "high" };
  /** @param {{ project: string, id: string, title: string, body: string, path: string }} n
   *  @param {(device?: string) => boolean} [wants] */
  const send = (n, wants = () => true) => Promise.all(subscriptions(dir).filter(s => wants(s.device)).map(s =>
    Promise.resolve().then(() => lib.sendNotification(s, JSON.stringify(payload(n)), opts))
      .catch(e => {
        if (e?.statusCode === 404 || e?.statusCode === 410) unsubscribe(dir, s.endpoint);
        else console.error(`board: push to ${new URL(s.endpoint).host} failed: ${e?.statusCode ?? ""} ${e?.body ?? e?.message ?? e}`);
      })));
  return { key: keys.publicKey, send };
}
