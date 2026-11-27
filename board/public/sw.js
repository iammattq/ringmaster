// The board's service worker (T59): shows a Web Push notification the board server sends (core/board/push.mjs) and,
// on a tap, opens the board at the item: an open board tab is focused and told to open it, else a new one opens. A
// repeat alert's Silence action (T187) posts to /api/silence instead.
// Nothing is cached: the board is live data.
//
// T173: a page load that can't reach the board (no network, or the proxy in front answering 502/503/504) gets a tiny
// page written here, "Can't reach the board" with Retry, instead of the white screen a Home Screen app shows for a failed
// load (it has no browser error page). It tries again by itself when the network comes back. Only navigations: the
// board's data and its assets go to the network as before, and nothing is stored.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

const OFFLINE_PAGE = `<!doctype html>
<html lang="en-CA"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#141417"><title>Board</title>
<style>
html,body{margin:0;height:100%;background:#141417;color:#e8e8ea;font:16px/1.5 -apple-system,BlinkMacSystemFont,"Inter","Segoe UI",sans-serif}
main{min-height:100%;display:flex;flex-direction:column;justify-content:center;gap:12px;box-sizing:border-box;
  padding:calc(env(safe-area-inset-top) + 24px) 24px calc(env(safe-area-inset-bottom) + 24px);max-width:420px;margin:0 auto}
h1{font-size:20px;font-weight:600;margin:0}
p{margin:0;color:#a1a1aa;font-size:14px}
button{align-self:flex-start;margin-top:8px;font:inherit;font-size:14px;font-weight:500;color:#141417;background:#e8e8ea;border:0;border-radius:8px;padding:8px 16px}
button:disabled{opacity:.6}
</style></head>
<body><main data-offline-page>
<h1>Can't reach the board</h1>
<p>The phone or the laptop is offline, or the board server isn't running. This page tries again by itself when the network is back.</p>
<button type="button" id="retry">Retry</button>
</main>
<script>
const b = document.getElementById('retry');
const go = () => { b.disabled = true; b.textContent = 'Trying…'; location.reload(); };
b.addEventListener('click', go);
addEventListener('online', go);
// the board answering again: load it (a probe, not a reload, so the page doesn't flash while it's down)
setInterval(() => { if (b.disabled) return; fetch('/', { cache: 'no-store' }).then(r => { if (r.ok) go(); }).catch(() => {}); }, 5000);
</script></body></html>`;

/** The offline page, as the answer to a navigation that failed. */
const offlinePage = () => new Response(OFFLINE_PAGE, { status: 503, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });

self.addEventListener('fetch', (e) => {
  if (e.request.mode !== 'navigate') return;
  e.respondWith(fetch(e.request).then(r => (r.status === 502 || r.status === 503 || r.status === 504 ? offlinePage() : r)).catch(offlinePage));
});

self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data ? e.data.text() : '' }; }
  // a repeat alert (T187): it alerts again under its tag, with its Silence actions where the browser shows actions
  const max = (self.Notification && self.Notification.maxActions) || 0;
  const actions = Array.isArray(d.actions) && max > 0 ? d.actions.slice(0, max) : [];
  e.waitUntil(self.registration.showNotification(d.title || 'Ringmaster', {
    body: d.body || '',
    tag: d.tag,
    renotify: !!(d.renotify && d.tag),
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    ...(actions.length ? { actions } : {}),
    data: { url: d.url || '/', project: d.project, key: d.key },
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  // a Silence action (T187): the board stops this alert's repeats for that long; nothing opens
  const data = e.notification.data || {};
  if (typeof e.action === 'string' && e.action.startsWith('silence-') && data.key) {
    e.waitUntil(fetch('/api/silence', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ project: data.project, key: data.key, for: e.action.slice(8) }) }).catch(() => {}));
    return;
  }
  const url = new URL((e.notification.data && e.notification.data.url) || '/', self.location.origin).href;
  e.waitUntil((async () => {
    const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const tab = open.find(c => new URL(c.url).origin === self.location.origin);
    if (tab) {
      await tab.focus();
      tab.postMessage({ type: 'open', url });
      return;
    }
    await self.clients.openWindow(url);
  })());
});
