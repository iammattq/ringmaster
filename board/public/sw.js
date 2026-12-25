// The board's service worker (T59): shows a Web Push notification the board server sends (core/board/push.mjs) and,
// on a tap, opens the board at the item: an open board tab is focused and told to open it, else a new one opens. A
// repeat alert's Silence action (T187) posts to /api/silence instead.
// Nothing is cached: the board is live data.
//
// T173: a page load that can't reach the board gets a page written here, with Retry, instead of the white screen a Home
// Screen app shows for a failed load (it has no browser error page). It tries again by itself. Only navigations: the
// board's data and its assets go to the network as before, and nothing is stored.
// T958: that page names the likely cause and its fix. The browser never says why a load failed, so this is all it goes on:
//   stopped    502, 503 or 504: Tailscale's proxy answered for the computer, the server behind it didn't. Certain
//   elsewhere  any other error at /, which the board always answers with a 200: something else replied. Certain
//   offline    the browser says this device has no network. Certain
//   here       the address is localhost: this computer, so neither sleep nor Tailscale is in it. Certain. (Any error reply
//              there is another program's: the board's own is a 200, and no proxy stands in front of it)
//   silent     nothing in ANSWER_MS: most likely asleep or off (its address was known, nobody replied). A list, in order
//   failed     refused at once: most likely Tailscale is off here (the name isn't known). A list, in order
// Never seen here: an address typed wrong, or a computer that never had Ringmaster. This worker is only at addresses that
// have shown the board. So they're worded as what can happen to one that did: its address changed, or it was removed.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

/** How long a page load may go unanswered: a computer that's asleep never refuses, and the browser's own wait is minutes. */
const ANSWER_MS = 10_000;

/** What a reply's status says is wrong, null when nothing is. The page runs this too (its source goes in it). */
function wrong(status, path) {
  if (status === 502 || status === 503 || status === 504) return 'stopped';
  return path === '/' && status >= 400 ? 'elsewhere' : null;
}

/** The addresses that are pages: the board and the previews. Only these are asked for with a limit and asked again by the
 *  page. A request given a limit is a new one: the browser marks it as the board's own (Sec-Fetch-Site, Origin), whatever
 *  site it came from, and the board's /api/ refuses by those marks. */
const isPage = (path) => path === '/' || /^\/preview(\/|$)/.test(path);

const DOCTOR = 'ringmaster setup --doctor';
const INSTALL = 'curl -fsSL https://raw.githubusercontent.com/iammattq/ringmaster/main/install.sh | bash';

/** The page's screens. `name` is the board's computer, `host` its address, `dev` what this is ("phone"), `previews`
 *  whether a preview was asked for (its own server). `list`: causes in order, else one cause and its fix. */
function screens({ name, host, dev, previews }) {
  const reached = ['done', `Reached ${name}`, host];
  const install = (where) => ({ h: 'If it says there’s no such command', p: `Ringmaster isn’t installed ${where} any more. Install it again with this.`, cmd: INSTALL });
  const asleep = { h: `${name} is asleep, turned off or offline`, p: `Wake ${name}. Work there stops while it sleeps, so keep it plugged in and set it not to sleep.` };
  const tailscale = { h: `Tailscale is off on this ${dev}`, p: `It’s what connects this ${dev} to ${name}. Open Tailscale, turn it on or sign in, then come back.` };
  return [
    { id: 'stopped', title: previews ? `The previews have stopped on ${name}` : `Ringmaster has stopped on ${name}`,
      lead: `The computer is on. Its ${previews ? 'previews server' : 'board'} isn’t.`,
      steps: [reached, ['blocked', previews ? 'The previews aren’t running' : 'Ringmaster isn’t running']],
      blocks: [
        { h: 'Likely cause', p: previews ? `The previews server stopped, or didn’t start after ${name} restarted.` : `The board stopped, or didn’t start after ${name} restarted. Your projects and what’s waiting on you are safe.` },
        { h: 'Fix', p: `On ${name}, run this. It finds what stopped and asks before starting it.`, cmd: DOCTOR },
        install('there'),
      ] },
    { id: 'elsewhere', title: `${name} is on, but Ringmaster isn’t answering`, lead: 'The computer replied, but not with Ringmaster’s board.',
      steps: [reached, ['blocked', 'Ringmaster isn’t at this address']],
      blocks: [
        { h: 'Likely cause', p: `Tailscale on ${name} no longer sends this address to the board, or Ringmaster’s settings there no longer name it.` },
        { h: 'Fix', p: `On ${name}, run this. If its “phone” line names another address, or none, set remoteHost to ${host} in Ringmaster’s config.json. Otherwise run the command that line ends with.`, cmd: 'ringmaster doctor' },
      ] },
    { id: 'offline', title: `This ${dev} is offline`, lead: `It has no network, so it can’t reach ${name}.`,
      steps: [['blocked', `No network on this ${dev}`], ['todo', `Reach ${name}`]],
      blocks: [
        { h: 'Likely cause', p: `Wi-Fi${dev === 'phone' ? ' and mobile data are' : ' is'} off or out of range, or airplane mode is on.` },
        { h: 'Fix', p: `Connect this ${dev} to a network. This page tries again by itself.` },
      ] },
    { id: 'here', title: 'Ringmaster isn’t running on this computer', lead: 'Nothing answered at this address.',
      blocks: [
        { h: 'Likely cause', p: 'The board stopped, or didn’t start after a restart. Your projects and what’s waiting on you are safe.' },
        { h: 'Fix', p: 'In a terminal, run this. It finds what stopped and asks before starting it.', cmd: DOCTOR },
        install('here'),
      ] },
    { id: 'here-silent', title: 'Ringmaster isn’t answering on this computer', lead: `It didn’t answer in ${ANSWER_MS / 1000} seconds.`,
      blocks: [
        { h: 'Likely cause', p: 'The board is stuck, or this computer is very busy.' },
        { h: 'Fix', p: 'Give it a minute: this page tries again by itself. If it stays, run this in a terminal. It says what’s wrong.', cmd: DOCTOR },
      ] },
    { id: 'here-elsewhere', title: 'Ringmaster isn’t at this address', lead: 'Another program on this computer answered.',
      blocks: [
        { h: 'Likely cause', p: 'The board stopped or moved to another port, and another program uses this one.' },
        { h: 'Fix', p: 'In a terminal, run this. Its “board” line says whether the board is running, and on which port.', cmd: 'ringmaster doctor' },
      ] },
    { id: 'silent', title: `${name} isn’t answering`, lead: 'From here the reason can’t be told for sure. Try these in order.',
      steps: [['blocked', `${name} didn’t answer`, `Tried for ${ANSWER_MS / 1000} seconds`]], list: true,
      blocks: [asleep, tailscale, { h: `This ${dev}’s connection is weak`, p: 'Move to a better one. This page tries again by itself.' }] },
    { id: 'failed', title: `This ${dev} can’t reach ${name}`, lead: 'From here the reason can’t be told for sure. Try these in order.',
      steps: [['blocked', `Couldn’t connect to ${name}`, host]], list: true,
      blocks: [tailscale, asleep,
        { h: 'The address has changed', p: `${name} was renamed, moved to another Tailscale account, or stopped sharing the board. On ${name}, run this and open the address it shows.`, cmd: 'tailscale serve status' }] },
  ];
}

const GLYPH = { done: '<path d="M5.4 8.2 7.2 10l3.4-3.8"/>', blocked: '<path d="M5.25 8h5.5"/>', todo: '' };
const SAYS = { done: 'Done', blocked: 'Failed', todo: 'Not checked yet' };
const step = ([mark, title, line]) => `<div class="row ${mark}"><svg viewBox="0 0 16 16" role="img" aria-label="${SAYS[mark]}"><circle cx="8" cy="8" r="6.5" pathLength="100"/>${GLYPH[mark]}</svg><span>${title}${line ? `<small>${line}</small>` : ''}</span></div>`;
const command = (cmd) => `<div class="cmd"><code>${cmd}</code><button type="button" class="copy" aria-label="Copy the command"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="14" height="14" rx="2"/><path d="M4 16a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2"/></svg><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg></button></div>`;
const block = ({ h, p, cmd }) => `<h2>${h}</h2><p>${p}</p>${cmd ? command(cmd) : ''}`;
const screen = ({ id, title, lead, steps, blocks, list }) => `<section data-cause="${id}" hidden><h1>${title}</h1><p class="lead">${lead}</p>
${steps ? `<div class="card">${steps.map(step).join('')}</div>` : ''}
${list ? `<ol class="card">${blocks.map(b => `<li>${block(b)}</li>`).join('')}</ol>` : `<div class="card pad">${blocks.map(block).join('')}</div>`}</section>`;

/** The offline page for what was seen: 'stopped' or 'elsewhere' (a reply), 'silent' or 'failed' (none). Its look is the
 *  board's (levain's cobalt-warm tokens, by value: no stylesheet can be loaded), in the mode the board was left in. */
const offlineHtml = (seen, url) => {
  const host = url.hostname, ua = self.navigator.userAgent;
  const about = { host, name: host.endsWith('.ts.net') ? host.split('.')[0] : host, dev: /iPhone|Android.*Mobile/.test(ua) ? 'phone' : 'device', previews: /^\/preview(\/|$)/.test(url.pathname) };
  return `<!doctype html>
<html lang="en-CA" class="dark"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#0e0d09"><title>Ringmaster</title>
<style>
:root{color-scheme:light;--ground:#f2f0ed;--card:#fcfaf8;--well:#f2f0ed;--strong:#0e0d09;--ink:#24221d;--muted:#4b4943;--line:#e5e3de;--good:#004f0d;--bad:#721c1c;--mark:#24221d}
.dark{color-scheme:dark;--ground:#0e0d09;--card:#24221d;--well:#0e0d09;--strong:#fffbf4;--ink:#fdf7ea;--muted:#cec6b5;--line:#3d3a35;--good:#72b875;--bad:#e6857e;--mark:#f5e9cf}
*{box-sizing:border-box}
[hidden]{display:none!important}
html,body{margin:0;background:var(--ground);color:var(--ink)}
body{min-height:100vh;min-height:100dvh;display:flex;flex-direction:column;font:14px/1.45 Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;-webkit-font-smoothing:antialiased;-webkit-text-size-adjust:100%}
header{display:flex;align-items:center;gap:8px;height:56px;padding:0 24px;color:var(--mark);margin-top:env(safe-area-inset-top)}
header .ring{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:1.2;stroke-linecap:round}
header .ring circle{stroke-dasharray:23.333 10}
header .word{height:27px}
main{flex:1;width:100%;max-width:512px;margin:0 auto;padding:8px 24px 24px;display:flex;flex-direction:column;gap:24px}
section{display:flex;flex-direction:column;gap:24px}
h1,h2,p,ol{margin:0;padding:0}
h1{font-size:24px;line-height:1.25;font-weight:600;letter-spacing:-.01em;text-wrap:balance;color:var(--strong)}
h2{font-size:14px;font-weight:600}
p{color:var(--muted);text-wrap:pretty}
.lead{font-size:16px;line-height:1.5;margin-top:-12px}
.card{border-radius:8px;background:var(--card);box-shadow:inset 0 0 0 1px var(--line);list-style:none}
.pad,li{padding:24px;display:flex;flex-direction:column;gap:8px}
.pad h2:not(:first-child){margin-top:8px}
li{padding:16px 24px;counter-increment:n}
li h2::before{content:counter(n) ". "}
.row+.row,li+li{border-top:1px solid var(--line)}
.row{display:flex;align-items:center;gap:12px;min-height:52px;padding:10px 24px;font-size:15px}
.row small{display:block;font-size:13px;color:var(--muted);overflow-wrap:anywhere}
.row svg{flex:none;width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round}
.row.done svg{color:var(--good)}
.row.blocked svg{color:var(--bad)}
.row.todo{color:var(--muted)}
.row.todo circle{stroke-dasharray:7 9.667}
.cmd{display:flex;align-items:center;gap:8px}
code{flex:1;min-width:0;padding:8px 12px;border-radius:6px;background:var(--well);font:13px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;overflow-wrap:anywhere}
button{font:inherit;font-weight:500;cursor:pointer;border:0;border-radius:8px;-webkit-tap-highlight-color:transparent}
button:focus-visible{outline:2px solid var(--ink);outline-offset:2px}
.copy{flex:none;display:grid;place-items:center;width:44px;height:44px;margin-right:-12px;color:inherit;background:none}
.copy svg{grid-area:1/1;width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
.copy svg+svg,.copy[data-ok] svg{visibility:hidden}
.copy[data-ok] svg+svg{visibility:visible}
#retry{min-height:36px;padding:0 16px;color:var(--ground);background:var(--strong)}
#retry:disabled{opacity:.6}
@media (max-width:767px){#retry{width:100%;min-height:44px}footer{margin-top:auto;padding-bottom:env(safe-area-inset-bottom)}}
@media (min-width:768px){main{padding-top:12vh}}
</style>
<script>
try {
  const mode = localStorage.getItem('theme') || 'dark', dark = mode === 'system' ? matchMedia('(prefers-color-scheme: dark)').matches : mode === 'dark';
  document.documentElement.classList.toggle('dark', dark);
  if (!dark) document.querySelector('meta[name="theme-color"]').content = '#f2f0ed';
} catch {}
</script></head>
<body>
<header><svg class="ring" viewBox="0.9 0.9 14.2 14.2" aria-hidden="true"><circle cx="8" cy="8" r="6.5" pathLength="100"/></svg><svg class="word" viewBox="4.4 4.3 634.6 174.7" role="img" aria-label="Ringmaster"><path fill="currentColor" fill-rule="evenodd" d="${WORDMARK}"/></svg></header>
<main data-offline-page aria-live="polite">
${screens(about).map(screen).join('\n')}
<footer><button type="button" id="retry">Retry</button></footer>
</main>
<script>
${wrong}
const b = document.getElementById('retry'), here = ${/^(localhost|127\.0\.0\.1|\[::1\])$/.test(host)};
const ask = ${isPage(url.pathname)} ? location.pathname + location.search : '/';
let seen = '${seen}', asking = false;
// the cause for what was last seen, and its screen; asked again as that changes (Tailscale on now, the computer still asleep)
const show = () => {
  const cause = here ? ({ silent: 'here-silent', failed: 'here' }[seen] || 'here-elsewhere') : (seen === 'silent' || seen === 'failed') && !navigator.onLine ? 'offline' : seen;
  document.querySelectorAll('[data-cause]').forEach(s => { s.hidden = s.dataset.cause !== cause; });
};
show();
const go = () => { b.disabled = true; b.textContent = 'Trying…'; location.reload(); };
b.addEventListener('click', go);
addEventListener('online', go);
addEventListener('offline', show);
// the board answering again: load it (a probe, not a reload, so the page doesn't flash while it's down)
setInterval(async () => {
  if (b.disabled || asking) return;
  asking = true;
  const quit = new AbortController(), timer = setTimeout(() => quit.abort(), ${ANSWER_MS});
  const said = await fetch(ask, { cache: 'no-store', signal: quit.signal }).then(r => wrong(r.status, ask.split('?')[0]), () => quit.signal.aborted ? 'silent' : 'failed');
  clearTimeout(timer);
  asking = false;
  if (b.disabled) return;
  if (said === null) go();
  else { seen = said; show(); }
}, 5000);
document.querySelectorAll('.copy').forEach(c => {
  if (!navigator.clipboard) { c.hidden = true; return; }
  c.addEventListener('click', () => navigator.clipboard.writeText(c.previousElementSibling.textContent).then(() => { c.dataset.ok = ''; setTimeout(() => { delete c.dataset.ok; }, 1500); }, () => {}));
});
</script></body></html>`;
};

/** The offline page, as the answer to a navigation that failed. */
const offlinePage = (seen, url) => new Response(offlineHtml(seen, url), { status: 503, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });

self.addEventListener('fetch', (e) => {
  if (e.request.mode !== 'navigate') return;
  const url = new URL(e.request.url);
  const answer = (r) => { const seen = wrong(r.status, url.pathname); return seen ? offlinePage(seen, url) : r; };
  // anything but a page goes as it came, with the marks of the site it came from (isPage)
  if (e.request.method !== 'GET' || !isPage(url.pathname)) { e.respondWith(fetch(e.request).then(answer, () => offlinePage('failed', url))); return; }
  // given up on, not only left: the browser holds the next request for the same address behind one still waiting, so
  // Retry would wait too
  const quit = new AbortController(), timer = setTimeout(() => quit.abort(), ANSWER_MS);
  e.respondWith(fetch(e.request, { signal: quit.signal }).then(r => { clearTimeout(timer); return answer(r); }, () => { clearTimeout(timer); return offlinePage(quit.signal.aborted ? 'silent' : 'failed', url); }));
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

// The word mark, as board/src/ly1/Wordmark.tsx draws it (test/board-sw.test.ts keeps them one). Last, for its length.
const WORDMARK = 'M 256.05 128.44 C 258.32 127.38 259.44 127.94 258.61 130.66 C 257.79 133.38 256.39 136.48 255.21 139.01 C 254.04 141.54 252.93 143.72 251.72 145.88 C 250.52 148.05 249.19 150.28 247.66 152.68 C 246.12 155.09 244.39 157.58 242.49 159.89 C 240.58 162.21 238.49 164.33 236.23 166.00 C 233.97 167.67 231.54 168.88 228.95 169.35 C 226.36 169.82 223.29 169.59 221.24 168.23 C 219.19 166.87 218.90 164.00 219.65 161.02 C 220.40 158.04 221.75 155.42 223.35 153.18 C 224.96 150.95 226.87 149.01 228.91 147.15 C 230.95 145.28 233.10 143.45 235.32 141.68 C 237.54 139.91 239.82 138.20 242.14 136.59 C 244.45 134.98 246.79 133.47 249.12 132.09 C 251.46 130.72 253.78 129.49 256.05 128.44 Z M 405.96 77.76 C 408.93 77.07 412.24 77.25 414.02 79.02 C 415.80 80.80 415.54 83.58 414.17 86.31 C 412.80 89.04 410.82 91.55 408.92 93.68 C 407.03 95.80 404.99 97.77 402.69 99.91 C 400.38 102.05 397.83 104.12 395.08 104.77 C 392.34 105.41 389.31 104.53 387.67 102.74 C 386.02 100.96 386.22 98.25 387.37 95.44 C 388.53 92.64 390.23 89.85 392.01 87.46 C 393.79 85.06 395.79 82.98 398.10 81.33 C 400.40 79.68 403.00 78.45 405.96 77.76 Z M 260.97 77.78 C 263.75 77.11 266.87 76.89 269.14 77.78 C 271.41 78.68 272.74 81.05 272.45 83.65 C 272.17 86.26 270.38 88.86 268.44 90.92 C 266.51 92.98 264.45 94.70 262.54 96.56 C 260.63 98.42 258.69 100.62 256.45 102.35 C 254.20 104.09 251.49 105.14 248.69 104.93 C 245.89 104.72 243.28 103.45 242.41 101.42 C 241.53 99.40 242.28 96.64 243.47 93.96 C 244.66 91.28 246.14 88.77 247.80 86.60 C 249.47 84.42 251.37 82.55 253.55 81.06 C 255.72 79.57 258.18 78.45 260.97 77.78 Z M 545.90 72.82 C 548.40 72.23 551.37 72.54 552.31 74.20 C 553.24 75.87 551.80 79.11 550.03 81.34 C 548.25 83.58 546.16 84.82 544.11 86.13 C 542.07 87.45 540.07 88.86 537.64 90.19 C 535.21 91.52 532.79 91.66 532.53 89.93 C 532.26 88.19 533.72 85.83 535.09 83.47 C 536.47 81.11 537.92 78.74 539.66 76.82 C 541.39 74.89 543.41 73.41 545.90 72.82 Z M 165.20 45.21 C 163.62 45.05 161.85 45.83 160.37 47.09 C 158.89 48.35 157.69 50.08 157.26 51.81 C 156.83 53.54 157.24 55.26 158.18 56.57 C 159.12 57.89 160.58 58.81 162.20 58.94 C 163.82 59.08 165.60 58.46 167.07 57.39 C 168.53 56.31 169.69 54.78 170.06 53.07 C 170.43 51.36 170.00 49.48 169.09 47.98 C 168.18 46.48 166.79 45.37 165.20 45.21 Z M 522.24 26.75 C 519.90 27.21 518.06 28.84 516.51 31.01 C 514.96 33.18 513.69 35.88 512.49 38.48 C 511.28 41.07 510.20 43.51 508.77 45.37 C 507.33 47.24 505.37 48.52 502.76 49.11 C 500.15 49.71 497.11 49.48 494.29 49.41 C 491.46 49.35 488.66 50.17 486.98 52.02 C 485.31 53.86 485.27 55.94 487.66 56.62 C 490.06 57.30 494.06 56.97 496.97 56.69 C 499.87 56.41 501.70 56.56 501.43 58.51 C 501.17 60.46 499.42 63.61 498.22 66.17 C 497.02 68.73 496.09 70.96 495.12 73.22 C 494.14 75.48 493.12 77.77 491.90 80.03 C 490.68 82.29 489.26 84.53 487.49 86.71 C 485.72 88.88 483.47 91.07 481.18 92.82 C 478.89 94.56 476.62 96.01 475.17 95.74 C 473.71 95.46 473.47 91.81 473.14 89.11 C 472.81 86.41 472.18 84.12 470.17 81.96 C 468.16 79.80 465.41 77.76 465.33 75.47 C 465.25 73.18 467.35 70.69 468.24 68.30 C 469.13 65.91 468.52 63.54 466.47 62.39 C 464.42 61.24 460.65 61.51 457.95 62.88 C 455.26 64.24 454.34 66.77 453.78 69.40 C 453.22 72.02 452.53 74.54 451.30 76.76 C 450.07 78.97 448.48 80.99 446.74 83.02 C 445.00 85.04 443.13 87.09 441.30 89.30 C 439.48 91.50 437.65 93.78 435.72 95.84 C 433.78 97.90 431.74 99.74 429.49 101.07 C 427.24 102.40 424.51 103.35 422.42 103.01 C 420.34 102.67 419.50 100.41 419.97 97.24 C 420.43 94.08 421.55 91.19 422.60 89.19 C 423.65 87.20 425.09 85.11 426.22 82.36 C 427.34 79.61 427.07 77.33 424.74 76.35 C 422.41 75.37 420.56 73.67 418.43 72.21 C 416.29 70.76 413.81 69.63 411.28 69.21 C 408.75 68.79 406.17 69.05 403.63 69.73 C 401.09 70.42 398.59 71.54 396.22 72.86 C 393.86 74.18 391.63 75.72 389.58 77.46 C 387.53 79.20 385.66 81.14 384.02 83.24 C 382.38 85.34 381.03 87.65 379.73 89.97 C 378.44 92.30 377.17 94.62 375.52 96.67 C 373.87 98.72 371.81 100.52 369.08 101.74 C 366.34 102.95 363.22 103.48 361.76 102.17 C 360.31 100.87 360.30 97.96 360.87 95.23 C 361.44 92.50 362.59 89.97 363.52 87.50 C 364.45 85.04 365.16 82.64 364.84 80.19 C 364.52 77.73 363.02 75.02 360.80 73.61 C 358.58 72.19 355.58 72.62 352.89 73.58 C 350.20 74.53 348.15 75.42 346.15 76.73 C 344.15 78.04 341.74 80.45 339.41 82.66 C 337.08 84.87 335.33 86.13 335.07 84.43 C 334.82 82.73 335.32 79.07 334.21 76.61 C 333.10 74.14 330.86 72.50 328.49 72.19 C 326.12 71.88 323.59 72.84 321.14 74.20 C 318.68 75.56 316.31 77.33 314.24 78.63 C 312.17 79.92 311.06 80.19 312.25 77.26 C 313.44 74.33 312.77 71.29 310.81 70.50 C 308.85 69.71 306.81 71.17 305.17 73.47 C 303.54 75.77 302.15 78.48 300.80 80.76 C 299.45 83.04 298.11 85.15 296.56 87.20 C 295.02 89.24 293.32 91.22 291.45 93.19 C 289.58 95.15 287.55 97.11 285.36 99.12 C 283.16 101.13 280.64 103.46 278.86 104.45 C 277.08 105.44 276.40 104.46 276.80 101.86 C 277.21 99.27 278.23 96.01 279.07 93.52 C 279.91 91.02 280.75 88.84 281.60 86.48 C 282.44 84.13 283.63 81.20 283.98 78.57 C 284.32 75.93 281.55 75.98 279.32 74.81 C 277.08 73.63 274.96 71.85 272.64 70.78 C 270.31 69.71 267.82 69.19 265.28 69.14 C 262.74 69.09 260.14 69.49 257.60 70.27 C 255.06 71.04 252.57 72.18 250.23 73.59 C 247.90 75.00 245.73 76.68 243.82 78.53 C 241.91 80.38 240.29 82.41 238.80 84.53 C 237.31 86.64 235.93 88.85 234.47 91.06 C 233.02 93.26 231.49 95.51 229.68 97.57 C 227.88 99.64 225.75 101.48 223.14 102.61 C 220.54 103.75 217.64 104.13 216.19 102.65 C 214.75 101.17 214.71 97.90 215.52 95.15 C 216.33 92.40 218.01 90.25 219.01 87.87 C 220.00 85.49 220.14 82.74 219.53 80.19 C 218.92 77.64 217.59 75.30 215.74 73.82 C 213.88 72.34 211.47 71.87 208.87 72.19 C 206.28 72.52 203.52 73.59 201.03 74.99 C 198.53 76.40 196.47 78.14 194.58 79.85 C 192.70 81.55 190.57 83.41 188.31 84.47 C 186.06 85.53 186.22 83.69 187.88 80.98 C 189.53 78.26 189.90 74.96 188.01 73.48 C 186.12 71.99 184.09 73.47 182.28 75.57 C 180.47 77.68 178.85 79.96 177.31 82.12 C 175.76 84.29 174.28 86.42 172.70 88.53 C 171.13 90.65 169.44 92.76 167.57 94.79 C 165.69 96.82 163.64 98.76 161.42 100.41 C 159.19 102.06 156.79 103.43 154.21 104.33 C 151.64 105.24 148.79 105.75 146.99 104.86 C 145.19 103.96 144.70 101.32 144.98 98.50 C 145.26 95.69 146.17 93.09 147.35 90.83 C 148.53 88.57 150.00 86.51 151.49 84.36 C 152.97 82.20 154.79 79.88 155.47 77.30 C 156.16 74.72 154.23 71.65 152.16 71.76 C 150.09 71.87 147.78 74.19 145.97 76.23 C 144.16 78.26 142.73 80.33 141.49 82.50 C 140.26 84.67 139.22 86.94 138.20 89.37 C 137.18 91.80 136.08 94.44 135.30 97.07 C 134.53 99.71 134.10 102.32 134.51 104.69 C 134.91 107.05 136.29 109.15 138.35 110.76 C 140.40 112.38 143.05 113.51 145.73 113.95 C 148.41 114.38 150.99 114.06 153.36 113.01 C 155.73 111.96 158.11 110.10 160.48 108.29 C 162.86 106.47 164.85 105.12 165.94 106.34 C 167.03 107.56 168.02 112.24 169.74 112.92 C 171.46 113.60 173.64 111.46 175.58 109.41 C 177.53 107.36 179.27 105.26 180.96 103.16 C 182.64 101.05 184.26 98.95 185.96 96.90 C 187.66 94.85 189.45 92.84 191.39 90.95 C 193.34 89.06 195.42 87.28 197.65 85.72 C 199.87 84.15 202.23 82.77 204.71 81.73 C 207.19 80.70 209.39 82.07 209.75 84.70 C 210.11 87.33 208.76 89.51 207.60 91.93 C 206.45 94.35 205.65 97.12 205.48 99.84 C 205.30 102.55 205.73 105.19 206.92 107.28 C 208.12 109.37 210.19 110.85 212.71 111.58 C 215.23 112.31 218.14 112.31 220.86 111.49 C 223.57 110.68 225.97 108.68 227.96 107.01 C 229.94 105.34 231.58 104.65 233.18 106.18 C 234.78 107.72 236.39 110.66 238.57 112.23 C 240.74 113.80 243.41 114.22 246.12 114.00 C 248.82 113.79 251.55 112.95 253.86 111.98 C 256.18 111.00 258.16 109.82 260.48 107.89 C 262.79 105.95 265.39 103.45 266.14 104.41 C 266.90 105.37 266.56 108.32 265.59 111.04 C 264.61 113.77 262.90 115.97 260.85 117.46 C 258.80 118.95 256.48 120.07 254.22 121.32 C 251.96 122.58 249.69 123.86 247.42 125.18 C 245.15 126.50 242.89 127.86 240.64 129.27 C 238.40 130.67 236.17 132.13 233.98 133.64 C 231.79 135.16 229.63 136.73 227.52 138.38 C 225.41 140.03 223.34 141.73 221.38 143.56 C 219.42 145.38 217.58 147.32 215.96 149.45 C 214.34 151.59 212.94 153.91 211.87 156.49 C 210.80 159.07 210.06 161.88 209.88 164.58 C 209.70 167.28 210.08 169.88 211.25 172.01 C 212.42 174.15 214.36 175.83 216.69 177.00 C 219.01 178.17 221.71 178.83 224.39 178.91 C 227.07 178.98 229.67 178.45 232.15 177.48 C 234.63 176.52 236.98 175.15 239.20 173.57 C 241.41 171.99 243.47 170.23 245.39 168.37 C 247.31 166.50 249.09 164.52 250.74 162.45 C 252.39 160.38 253.92 158.22 255.34 155.99 C 256.76 153.76 258.07 151.47 259.29 149.15 C 260.52 146.82 261.65 144.46 262.70 142.09 C 263.76 139.72 264.75 137.34 265.68 134.95 C 266.61 132.56 267.49 130.14 268.34 127.69 C 269.19 125.24 269.91 122.67 271.01 120.33 C 272.10 117.99 273.83 116.07 276.03 114.45 C 278.23 112.84 280.57 111.37 282.48 109.46 C 284.40 107.55 287.03 104.43 288.80 103.65 C 290.57 102.87 290.33 106.11 290.70 108.91 C 291.08 111.72 293.33 112.19 295.70 111.12 C 298.06 110.04 299.87 107.80 301.24 105.43 C 302.61 103.05 303.81 100.61 305.22 98.46 C 306.63 96.30 308.18 94.30 309.93 92.30 C 311.68 90.31 313.64 88.31 315.87 86.17 C 318.11 84.03 320.64 81.67 322.56 81.38 C 324.48 81.09 325.70 83.59 325.83 86.47 C 325.96 89.34 324.71 91.68 323.39 93.88 C 322.06 96.07 320.97 99.03 321.19 101.77 C 321.42 104.51 323.21 106.14 325.72 105.91 C 328.23 105.67 330.83 103.93 332.56 101.67 C 334.29 99.42 335.58 96.76 337.17 94.78 C 338.77 92.80 340.59 91.24 342.73 89.23 C 344.86 87.21 347.43 84.35 349.65 82.91 C 351.87 81.47 353.71 82.26 354.43 84.52 C 355.15 86.78 354.37 89.55 353.07 91.95 C 351.77 94.36 350.61 96.94 350.65 99.71 C 350.69 102.49 351.59 105.28 353.08 107.47 C 354.57 109.65 356.66 111.15 359.04 111.55 C 361.42 111.95 364.09 111.42 366.68 110.42 C 369.28 109.42 371.80 107.91 373.89 106.50 C 375.98 105.09 377.25 106.08 378.80 108.48 C 380.34 110.88 382.67 112.58 385.20 113.43 C 387.73 114.29 390.38 114.28 392.95 113.69 C 395.53 113.11 398.04 111.97 400.36 110.64 C 402.68 109.30 404.77 107.82 406.89 105.90 C 409.01 103.97 410.22 103.90 411.37 106.16 C 412.51 108.42 414.82 110.62 417.22 111.50 C 419.62 112.38 422.23 112.25 424.79 111.53 C 427.36 110.80 429.87 109.48 432.13 107.93 C 434.38 106.39 436.41 104.59 438.31 102.67 C 440.20 100.75 441.98 98.70 443.72 96.65 C 445.46 94.60 447.20 92.62 448.92 90.52 C 450.64 88.41 452.26 85.69 453.90 83.43 C 455.53 81.18 457.53 81.49 459.32 82.97 C 461.11 84.46 462.64 86.86 463.52 89.54 C 464.39 92.23 464.60 95.19 463.73 97.81 C 462.85 100.42 460.89 102.68 458.54 103.59 C 456.19 104.51 453.49 103.66 450.91 102.69 C 448.32 101.73 445.77 100.67 443.85 102.39 C 441.93 104.11 441.78 107.06 443.46 109.03 C 445.15 111.00 447.92 112.34 450.53 112.83 C 453.15 113.33 455.85 113.10 458.45 112.49 C 461.05 111.88 463.51 110.92 465.81 109.77 C 468.11 108.63 470.28 107.28 472.44 105.79 C 474.59 104.29 476.74 102.65 478.96 100.94 C 481.17 99.22 483.40 97.49 485.34 96.15 C 487.28 94.82 488.62 94.60 488.97 97.47 C 489.32 100.33 489.78 103.27 491.00 105.60 C 492.21 107.93 494.28 109.76 496.71 110.99 C 499.14 112.22 501.80 112.84 504.38 112.88 C 506.97 112.91 509.54 112.38 512.00 111.37 C 514.46 110.37 516.81 108.71 518.99 107.18 C 521.17 105.65 523.17 104.68 525.03 105.68 C 526.89 106.69 528.68 109.13 530.81 110.85 C 532.94 112.57 535.44 113.50 538.08 113.89 C 540.72 114.28 543.49 114.14 546.16 113.70 C 548.83 113.27 551.38 112.57 553.83 111.64 C 556.27 110.71 558.61 109.56 560.85 108.21 C 563.10 106.87 565.24 105.34 567.31 103.66 C 569.37 101.99 571.35 100.16 573.25 98.24 C 575.16 96.31 577.00 94.28 578.76 92.18 C 580.53 90.09 582.19 87.93 583.67 85.74 C 585.15 83.55 586.43 81.33 588.60 80.58 C 590.77 79.83 594.41 80.92 596.37 82.55 C 598.33 84.19 597.59 86.00 595.96 88.01 C 594.33 90.01 592.47 92.40 591.40 95.04 C 590.34 97.68 589.82 100.50 589.99 103.14 C 590.15 105.78 591.05 108.21 592.62 110.19 C 594.18 112.18 596.35 113.76 598.77 114.91 C 601.19 116.05 603.87 116.75 606.49 116.96 C 609.10 117.17 611.68 116.92 614.20 116.28 C 616.73 115.65 619.18 114.63 621.53 113.33 C 623.89 112.02 626.14 110.42 628.26 108.62 C 630.37 106.82 632.35 104.82 634.16 102.70 C 635.97 100.58 637.88 98.34 638.72 96.09 C 639.57 93.84 638.24 90.84 635.87 90.09 C 633.50 89.35 631.55 92.47 629.95 94.82 C 628.35 97.17 626.96 99.44 625.03 101.28 C 623.11 103.12 620.68 104.54 618.36 105.89 C 616.04 107.24 613.90 108.59 611.32 109.03 C 608.74 109.47 605.48 108.85 603.12 107.50 C 600.76 106.15 599.63 104.10 599.54 101.76 C 599.44 99.42 600.31 96.81 601.68 94.34 C 603.06 91.87 605.08 89.69 606.77 87.65 C 608.45 85.62 609.52 83.40 608.91 80.85 C 608.30 78.30 606.29 75.95 603.61 75.25 C 600.93 74.56 597.72 74.95 595.46 74.28 C 593.19 73.61 591.75 72.11 591.48 69.61 C 591.22 67.11 591.95 63.74 590.56 61.83 C 589.16 59.92 585.65 59.46 582.99 60.12 C 580.33 60.78 578.51 62.56 577.22 64.88 C 575.92 67.19 575.51 70.02 577.03 72.47 C 578.55 74.92 579.33 77.09 578.90 79.23 C 578.48 81.38 577.04 83.57 575.17 85.78 C 573.29 87.98 571.07 90.12 569.04 92.04 C 567.00 93.96 565.02 95.69 562.98 97.27 C 560.93 98.85 558.82 100.27 556.52 101.56 C 554.22 102.86 551.71 104.04 549.16 104.77 C 546.60 105.50 543.99 105.77 541.49 105.22 C 538.98 104.67 536.36 103.12 535.28 101.45 C 534.21 99.78 535.34 98.22 537.72 96.95 C 540.10 95.67 543.13 94.57 545.67 93.41 C 548.21 92.25 550.53 91.04 552.56 89.53 C 554.59 88.01 556.34 86.19 557.74 83.84 C 559.15 81.49 560.19 78.67 560.56 75.97 C 560.93 73.26 560.64 70.66 559.37 68.75 C 558.10 66.84 555.78 65.66 553.06 65.13 C 550.34 64.60 547.23 64.71 544.41 65.34 C 541.59 65.97 539.17 67.13 537.08 68.64 C 534.98 70.15 533.18 72.00 531.50 74.00 C 529.82 76.01 528.20 78.12 526.70 80.30 C 525.20 82.48 524.04 84.86 523.64 87.62 C 523.23 90.39 523.20 93.28 522.04 95.34 C 520.88 97.39 518.87 98.85 516.46 100.38 C 514.04 101.91 511.21 103.60 508.63 103.96 C 506.05 104.33 503.72 103.42 501.89 101.79 C 500.06 100.17 498.74 97.83 498.18 95.34 C 497.63 92.86 497.92 90.28 498.68 87.73 C 499.44 85.18 500.66 82.63 501.88 80.17 C 503.11 77.71 504.26 75.35 505.34 73.06 C 506.42 70.78 507.48 68.55 508.68 66.32 C 509.87 64.09 511.20 61.77 512.81 59.62 C 514.42 57.48 516.31 55.77 518.61 55.20 C 520.90 54.64 523.64 54.93 526.79 55.11 C 529.93 55.29 533.30 55.42 535.78 54.85 C 538.26 54.28 539.86 52.75 539.42 50.52 C 538.98 48.28 535.57 47.62 532.58 47.75 C 529.60 47.89 526.54 48.49 523.73 48.27 C 520.93 48.04 520.54 45.74 521.44 43.77 C 522.34 41.80 524.26 39.93 525.85 37.32 C 527.44 34.70 528.71 31.29 528.06 29.15 C 527.41 27.02 524.58 26.29 522.24 26.75 Z M 94.13 4.64 C 91.46 4.84 88.82 5.14 86.22 5.54 C 83.62 5.93 81.05 6.42 78.52 7.00 C 75.98 7.58 73.49 8.25 71.02 9.01 C 68.56 9.78 66.13 10.63 63.73 11.57 C 61.33 12.51 58.97 13.54 56.64 14.65 C 54.31 15.77 52.01 16.97 49.75 18.26 C 47.49 19.55 45.26 20.92 43.06 22.37 C 40.87 23.83 38.70 25.36 36.57 26.98 C 34.44 28.60 32.34 30.30 30.28 32.08 C 28.23 33.85 26.22 35.71 24.28 37.63 C 22.34 39.55 20.48 41.54 18.71 43.60 C 16.94 45.65 15.27 47.77 13.73 49.94 C 12.18 52.11 10.76 54.34 9.48 56.61 C 8.21 58.89 7.07 61.21 6.19 63.61 C 5.32 66.02 4.72 68.53 4.53 71.18 C 4.35 73.84 4.59 76.76 5.38 79.30 C 6.18 81.83 7.53 83.94 9.57 84.85 C 11.61 85.77 15.14 85.35 16.06 83.48 C 16.98 81.62 15.85 78.78 15.10 76.15 C 14.34 73.52 14.01 70.92 14.46 68.44 C 14.91 65.95 15.97 63.56 17.29 61.25 C 18.61 58.93 20.15 56.69 21.77 54.51 C 23.38 52.34 25.10 50.23 26.91 48.20 C 28.72 46.16 30.61 44.21 32.58 42.33 C 34.54 40.45 36.58 38.65 38.66 36.93 C 40.75 35.22 42.88 33.59 45.05 32.05 C 47.22 30.51 49.42 29.06 51.65 27.70 C 53.88 26.34 56.14 25.08 58.43 23.90 C 60.72 22.72 63.05 21.64 65.43 20.64 C 67.80 19.64 70.21 18.74 72.66 17.92 C 75.12 17.10 77.62 16.37 80.17 15.74 C 82.71 15.10 85.30 14.57 87.91 14.17 C 90.52 13.76 93.16 13.49 95.81 13.37 C 98.45 13.25 101.11 13.28 103.76 13.50 C 106.41 13.72 109.06 14.12 111.65 14.76 C 114.24 15.40 116.74 16.29 119.05 17.53 C 121.36 18.78 123.47 20.41 125.28 22.38 C 127.08 24.36 128.59 26.64 129.69 29.05 C 130.79 31.46 131.47 33.99 131.68 36.49 C 131.89 39.00 131.66 41.50 131.07 43.96 C 130.48 46.43 129.54 48.85 128.33 51.21 C 127.12 53.56 125.64 55.84 123.99 58.02 C 122.33 60.20 120.50 62.27 118.58 64.20 C 116.66 66.13 114.65 67.92 112.56 69.57 C 110.47 71.21 108.30 72.71 106.06 74.04 C 103.81 75.38 101.51 76.56 99.14 77.57 C 96.77 78.58 94.35 79.42 91.88 80.09 C 89.41 80.75 86.90 81.25 84.33 81.51 C 81.76 81.77 79.12 81.77 76.37 81.40 C 73.61 81.03 70.40 80.30 68.38 79.02 C 66.37 77.74 66.41 75.77 67.60 73.53 C 68.78 71.28 70.25 68.96 71.41 66.75 C 72.56 64.53 73.63 62.36 74.89 60.15 C 76.15 57.94 77.70 55.68 79.46 53.36 C 81.22 51.04 83.03 48.68 84.15 46.39 C 85.27 44.10 85.62 41.82 84.65 39.83 C 83.68 37.84 81.63 36.44 79.68 37.32 C 77.73 38.19 75.76 40.92 74.05 43.36 C 72.34 45.80 70.86 48.06 69.49 50.25 C 68.12 52.44 66.86 54.56 65.59 56.71 C 64.33 58.86 63.04 61.06 61.73 63.29 C 60.43 65.52 59.10 67.78 57.76 70.07 C 56.43 72.35 55.09 74.64 53.76 76.94 C 52.42 79.23 51.10 81.52 49.79 83.79 C 48.47 86.05 47.18 88.30 45.92 90.51 C 44.65 92.72 43.41 94.90 42.17 97.10 C 40.94 99.29 39.71 101.49 38.48 103.72 C 37.25 105.95 36.01 108.22 34.76 110.56 C 33.51 112.90 32.24 115.30 30.93 117.79 C 29.63 120.29 28.27 122.90 27.57 125.30 C 26.88 127.70 26.85 129.88 28.23 131.53 C 29.61 133.19 32.61 134.37 34.95 133.87 C 37.29 133.37 38.59 130.84 39.68 128.18 C 40.77 125.53 41.81 123.02 42.87 120.67 C 43.93 118.31 45.01 116.07 46.16 113.86 C 47.30 111.64 48.53 109.44 49.77 107.19 C 51.01 104.94 52.25 102.64 53.39 100.21 C 54.53 97.79 55.45 95.06 56.56 92.74 C 57.67 90.41 59.25 88.86 61.49 88.71 C 63.73 88.56 66.29 89.49 68.29 90.82 C 70.29 92.16 71.91 93.96 73.37 96.00 C 74.84 98.03 76.15 100.29 77.53 102.54 C 78.90 104.78 80.32 107.03 81.79 109.26 C 83.25 111.50 84.77 113.71 86.35 115.89 C 87.92 118.06 89.56 120.20 91.26 122.27 C 92.96 124.35 94.73 126.36 96.57 128.29 C 98.42 130.22 100.34 132.07 102.34 133.81 C 104.34 135.55 106.42 137.20 108.56 138.74 C 110.71 140.28 112.92 141.72 115.19 143.05 C 117.46 144.38 119.79 145.60 122.17 146.71 C 124.54 147.83 126.97 148.83 129.44 149.72 C 131.90 150.60 134.40 151.37 136.94 152.02 C 139.47 152.68 142.04 153.21 144.62 153.62 C 147.21 154.03 149.81 154.31 152.43 154.47 C 155.04 154.63 157.67 154.66 160.30 154.55 C 162.93 154.45 165.56 154.22 168.18 153.84 C 170.79 153.46 173.40 152.94 175.98 152.27 C 178.55 151.59 181.11 150.76 183.62 149.76 C 186.13 148.76 188.61 147.60 191.01 146.26 C 193.41 144.92 195.63 143.39 196.05 141.65 C 196.47 139.91 194.79 137.73 192.71 137.34 C 190.63 136.96 188.29 138.62 185.83 140.11 C 183.36 141.61 180.76 142.55 178.12 143.18 C 175.49 143.81 172.83 144.27 170.17 144.61 C 167.50 144.94 164.83 145.14 162.16 145.20 C 159.49 145.26 156.83 145.18 154.18 144.97 C 151.53 144.76 148.90 144.42 146.30 143.94 C 143.70 143.47 141.12 142.86 138.59 142.12 C 136.06 141.39 133.57 140.52 131.13 139.53 C 128.69 138.54 126.31 137.43 124.00 136.19 C 121.68 134.95 119.43 133.58 117.27 132.10 C 115.10 130.61 113.01 129.01 110.99 127.30 C 108.97 125.59 107.03 123.78 105.14 121.88 C 103.26 119.99 101.43 118.01 99.66 115.96 C 97.89 113.92 96.17 111.82 94.49 109.67 C 92.81 107.52 91.17 105.33 89.57 103.11 C 87.97 100.89 86.43 98.64 85.20 96.37 C 83.96 94.10 83.42 91.99 85.21 91.06 C 86.99 90.12 89.32 89.43 91.81 88.75 C 94.30 88.08 96.98 87.44 99.58 86.67 C 102.17 85.90 104.67 84.99 107.07 83.94 C 109.47 82.89 111.78 81.70 114.00 80.37 C 116.21 79.05 118.34 77.58 120.38 75.98 C 122.41 74.37 124.36 72.63 126.23 70.75 C 128.10 68.87 129.89 66.85 131.58 64.70 C 133.27 62.55 134.85 60.27 136.26 57.91 C 137.66 55.55 138.89 53.10 139.87 50.60 C 140.85 48.10 141.58 45.55 141.99 42.99 C 142.41 40.43 142.50 37.85 142.22 35.29 C 141.94 32.74 141.30 30.21 140.35 27.77 C 139.41 25.33 138.16 22.98 136.66 20.79 C 135.16 18.59 133.42 16.54 131.48 14.71 C 129.54 12.88 127.41 11.26 125.14 9.91 C 122.87 8.57 120.47 7.51 117.97 6.70 C 115.47 5.88 112.88 5.32 110.24 4.94 C 107.60 4.57 104.91 4.39 102.21 4.35 C 99.51 4.32 96.80 4.43 94.13 4.64 Z';
