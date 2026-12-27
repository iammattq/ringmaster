// Notifications on this browser (T59, D341): the board's service worker (public/sw.js) and a Web Push subscription,
// turned on and off by the Notifications row in the bell's popover beside Your work (ly1/NotifyBell.tsx). The
// board server sends each new Your work item to every subscription (core/board/push.mjs). Turning it on needs a tap:
// the browser asks for permission then.
//
// On the laptop itself (a localhost page) the board server already shows each item on the desktop (notify-send): the
// switch there turns those on and off for the project (T108: the `desktop-notify` action, settings.json `desktopNotify`)
// and never subscribes the browser, so nothing shows twice. Without notify-send, the switch is the Web Push one.
import { useCallback, useEffect, useState } from 'react';
import { DEMO, pickProject } from './api';
import type { BoardAction } from '../../core/types';
import { awaitingServer, isLocal, keyBytes, needsInstall, rowFor, watchPermission, type Support } from './notifyRow';

const supported = () => typeof navigator !== 'undefined' && 'serviceWorker' in navigator && typeof window !== 'undefined' && 'PushManager' in window && 'Notification' in window;
const standalone = () => matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
const qFor = (project: string) => (project ? `?project=${encodeURIComponent(project)}` : '');
const post = (path: string, body: unknown) => fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

/** Registers the service worker once the page loads (so a tap on a notification can find the board). */
export function registerWorker() {
  if (DEMO || typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}

/** The Notifications row's state and its switch. */
export function useNotifications(project: string) {
  const [server, setServer] = useState<{ on: boolean; key: string | null; desktop: boolean; desktopOn?: boolean } | null>(null);
  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [perm, setPerm] = useState<NotificationPermission | null>(() => (typeof Notification !== 'undefined' ? Notification.permission : null));

  useEffect(() => {
    if (DEMO) return;
    let stop = false;
    // another project: its answer, never the last one's desktopOn; on the laptop's page, no answer at all says the server is off
    setServer(null);
    fetch('/api/push' + qFor(project)).then(r => r.json()).then(v => { if (!stop) setServer(v); })
      .catch(() => { if (!stop && isLocal(location.host)) setServer({ on: false, key: null, desktop: false }); });
    if (supported()) navigator.serviceWorker.getRegistration().then(r => r?.pushManager.getSubscription()).then(s => { if (!stop) setOn(!!s); }).catch(() => {});
    return () => { stop = true; };
  }, [project]);
  // the preview's laptop switch (?notify=desktop), on until it is turned off
  const [demoDesktop, setDemoDesktop] = useState(true);
  // a change made in the browser's settings (blocked, allowed again) shows without a reload
  useEffect(() => (DEMO ? undefined : watchPermission(navigator.permissions as never, setPerm)), []);

  // the preview's stand-ins (?notify=desktop: the laptop's switch; ?notify=install: an iPhone tab), for the sample checks
  const shown = DEMO ? new URLSearchParams(location.search).get('notify') : null;
  const laptop = DEMO ? shown === 'desktop' : isLocal(location.host) && !!server?.desktop;
  const support: Support = DEMO ? (shown === 'install' ? 'install' : 'ok')
    : needsInstall(navigator.userAgent, navigator.maxTouchPoints ?? 0, standalone()) ? 'install'
    : !supported() ? 'unsupported'
    : server && !server.on ? 'server-off'
    : perm === 'denied' ? 'denied' : 'ok';
  const row = rowFor({ local: laptop, desktop: laptop, desktopOn: DEMO ? demoDesktop : server?.desktopOn ?? true, support, on });

  const toggle = useCallback(async (want: boolean) => {
    setError('');
    if (DEMO) { if (laptop) setDemoDesktop(want); else setOn(want); return; }
    setBusy(true);
    try {
      if (laptop) {
        // the laptop's desktop notifications for this project (T108): the board server's setting, not a subscription
        const r = await post('/api/action' + qFor(project), { kind: 'desktop-notify', on: want } satisfies BoardAction);
        if (!r.ok) throw new Error((await r.json().catch(() => ({})))?.error ?? 'the board refused it');
        setServer(s => (s ? { ...s, desktopOn: want } : s));
      } else if (want) {
        // the permission prompt first, while the tap still counts
        const p = await Notification.requestPermission();
        setPerm(p);
        if (p !== 'granted') return;
        const key = server?.key ?? (await (await fetch('/api/push')).json()).key;
        if (!key) throw new Error('the board server has no push key');
        const reg = await navigator.serviceWorker.register('/sw.js');
        await navigator.serviceWorker.ready;
        const sub = (await reg.pushManager.getSubscription()) ?? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) });
        const r = await post('/api/push/subscribe', { subscription: sub.toJSON() });
        if (!r.ok) throw new Error((await r.json().catch(() => ({})))?.error ?? 'the board refused it');
        setOn(true);
      } else {
        const sub = await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription();
        if (sub) { await post('/api/push/unsubscribe', { endpoint: sub.endpoint }); await sub.unsubscribe(); }
        setOn(false);
      }
    } catch (e) {
      setError(`Couldn’t turn notifications ${want ? 'on' : 'off'}: ${e instanceof Error ? e.message : String(e)}`);
    } finally { setBusy(false); }
  }, [server, laptop, project]);

  const waiting = !DEMO && awaitingServer(isLocal(location.host), server);
  return { row, busy: busy || waiting, error, toggle };
}

const OPEN = 'rm-open';
/** Opens item `id` as a notification's tap would (T1031). */
export const openAsked = (id: string) => void window.dispatchEvent(new CustomEvent(OPEN, { detail: id }));
/** The item a notification asked for: `?open=<id>` in the address (a new tab), or a tap while the board is open (the
 *  service worker's message): another project's board is shown first. Calls `onOpen` with the id. */
export function useOpenRequests(onOpen: (id: string) => void) {
  useEffect(() => {
    const first = new URLSearchParams(location.search).get('open');
    if (first) {
      onOpen(first);
      const u = new URL(location.href); u.searchParams.delete('open'); history.replaceState(null, '', u);
    }
    const fromWorker = (e: MessageEvent) => {
      if (e.data?.type !== 'open') return;
      const u = new URL(e.data.url, location.href), project = u.searchParams.get('project'), id = u.searchParams.get('open');
      if (project && project !== (new URLSearchParams(location.search).get('project') ?? '')) pickProject(project);
      if (id) window.dispatchEvent(new CustomEvent(OPEN, { detail: id }));
    };
    const asked = (e: Event) => onOpen((e as CustomEvent<string>).detail);
    navigator.serviceWorker?.addEventListener('message', fromWorker);
    window.addEventListener(OPEN, asked);
    return () => { navigator.serviceWorker?.removeEventListener('message', fromWorker); window.removeEventListener(OPEN, asked); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
}
