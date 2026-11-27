// The Notifications row's rules (T59), pure, so the server-side tests reach them (test/board-notify.test.ts).

/** What the row shows: the switch, a plain line, or why it can't be turned on; `on` is what the bell shows. */
export type Row =
  | { kind: 'switch'; on: boolean }
  | { kind: 'line'; text: string; on: boolean };

export type Support = 'ok' | 'install' | 'unsupported' | 'denied' | 'server-off';

/** The row's rule (D341, the PM's answer on T59): on a localhost page where the board server shows them on the desktop,
 *  the switch turns those on and off (`desktopOn`, the project's settings.json `desktopNotify`, T108), not this
 *  browser's Web Push; an iPhone outside the Home Screen app says to add it; otherwise the switch, unless the browser can't. */
export function rowFor({ local, desktop, desktopOn = true, support, on }: { local: boolean; desktop: boolean; desktopOn?: boolean; support: Support; on: boolean }): Row {
  if (local && desktop) return { kind: 'switch', on: desktopOn };
  if (support === 'install') return { kind: 'line', text: 'Add the board to your Home Screen to get notifications', on: false };
  if (support === 'unsupported') return { kind: 'line', text: 'This browser can’t show notifications', on: false };
  if (support === 'server-off') return { kind: 'line', text: 'Off: the board server can’t send them (see ringmaster doctor)', on: false };
  // blocked: nothing can arrive, whatever the subscription says, so the bell says off
  if (support === 'denied') return { kind: 'line', text: 'Blocked in this browser’s settings for the board', on: false };
  return { kind: 'switch', on };
}

/** Whether the row waits for the board server's answer (T108 review): on a localhost page the switch may be the
 *  laptop's (desktop notifications) or this browser's (Web Push), and only GET /api/push says which, so until it
 *  answers the switch is disabled: a tap then would ask the browser's permission and subscribe by mistake. */
export const awaitingServer = (local: boolean, server: unknown) => local && server == null;

/** An iPhone or iPad (iPadOS says Macintosh, with touch). */
export const isIOS = (ua: string, touchPoints: number) => /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && touchPoints > 1);

/** An iPhone or iPad's browser tab (push works only from the Home Screen app there). */
export function needsInstall(ua: string, touchPoints: number, standalone: boolean) {
  return isIOS(ua, touchPoints) && !standalone;
}

/** A page served from this machine itself. */
export const isLocal = (host: string) => /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host);

/** base64url → the bytes `applicationServerKey` takes. */
export function keyBytes(b64: string) {
  const s = atob((b64 + '='.repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(s, c => c.charCodeAt(0));
}


type PermissionLike = { state: string; addEventListener?: (t: 'change', f: () => void) => void; removeEventListener?: (t: 'change', f: () => void) => void; onchange?: (() => void) | null };

/** Follows the notifications permission (granted, denied, or "default" for the browser's "prompt") through
 *  `permissions.query` and its change event, so the bell follows a change made in the browser's settings without a
 *  reload. Where the Permissions API can't (none, or no "notifications" name), it does nothing. Returns the stop. */
export function watchPermission(permissions: { query?: (d: { name: 'notifications' }) => Promise<PermissionLike> } | undefined, set: (p: 'granted' | 'denied' | 'default') => void) {
  if (typeof permissions?.query !== 'function') return () => {};
  let stop = false, status: PermissionLike | null = null;
  const tell = () => { if (!stop && status) set(status.state === 'granted' || status.state === 'denied' ? status.state : 'default'); };
  permissions.query({ name: 'notifications' }).then(s => {
    if (stop) return;
    status = s;
    tell();
    if (s.addEventListener) s.addEventListener('change', tell); else s.onchange = tell;
  }).catch(() => {});
  return () => {
    stop = true;
    if (status?.removeEventListener) status.removeEventListener('change', tell); else if (status) status.onchange = null;
  };
}
