// The page the board gives a device it doesn't know (T957), at any address on its tailnet name: how to approve it, and a
// field for the code. At /pair#<code>, where `ringmaster phone`'s QR code leads, it sends that code by itself: what's
// after # never reaches a server or its logs, and an address that's only looked up ahead uses no code up.
// One page with nothing to load, as the board's own files are refused here too. Its look is the offline page's
// (board/public/sw.js): levain's cobalt-warm tokens by value, in the mode the board was left in.

/** What a refused request is told, in a page or in an API's reply. */
export const NOT_APPROVED = "This phone isn’t approved: run ringmaster phone on the computer and scan its code";

/** The headers the page goes with: only its own script runs, and it talks to this board alone. */
export const pairHeaders = (nonce) => ({
  "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer", "x-content-type-options": "nosniff",
  "content-security-policy": `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; connect-src 'self'; img-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
});

/** The page, for a browser with this user agent. */
export const pairPage = (nonce, ua) => {
  const dev = /iPhone|Android.*Mobile/.test(String(ua ?? "")) ? "phone" : "device";
  // a desktop has no camera to point at the code: it types it. So does an iPad, which says it's a Mac
  const desk = /Windows|Macintosh|CrOS|X11/.test(String(ua ?? "")), where = desk ? "the board’s computer" : "the computer";
  return `<!doctype html>
<html lang="en-CA" class="dark"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#0e0d09"><title>Ringmaster</title>
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<style>
:root{color-scheme:light;--ground:#f2f0ed;--card:#fcfaf8;--well:#f2f0ed;--strong:#0e0d09;--ink:#24221d;--muted:#4b4943;--line:#e5e3de;--edge:#8a867c;--bad:#721c1c}
.dark{color-scheme:dark;--ground:#0e0d09;--card:#24221d;--well:#0e0d09;--strong:#fffbf4;--ink:#fdf7ea;--muted:#cec6b5;--line:#3d3a35;--edge:#8a8475;--bad:#e6857e}
*{box-sizing:border-box}
[hidden]{display:none!important}
html,body{margin:0;background:var(--ground);color:var(--ink)}
body{min-height:100vh;min-height:100dvh;font:14px/1.45 Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;-webkit-font-smoothing:antialiased;-webkit-text-size-adjust:100%}
header{display:flex;align-items:center;gap:8px;height:56px;padding:0 24px;margin-top:env(safe-area-inset-top);font-size:16px;font-weight:600}
header svg{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:1.2;stroke-linecap:round}
header circle{stroke-dasharray:23.333 10}
main{max-width:512px;margin:0 auto;padding:8px 24px calc(24px + env(safe-area-inset-bottom));display:flex;flex-direction:column;gap:24px}
h1,h2,p,ol{margin:0;padding:0}
h1{font-size:24px;line-height:1.25;font-weight:600;letter-spacing:-.01em;text-wrap:balance;color:var(--strong)}
h2,label{display:block;font-size:14px;font-weight:600}
p{color:var(--muted);text-wrap:pretty}
.lead{font-size:16px;line-height:1.5;margin-top:-12px}
ol{border-radius:8px;background:var(--card);box-shadow:inset 0 0 0 1px var(--line);list-style:none}
li{padding:16px 24px;display:flex;flex-direction:column;gap:8px}
li+li{border-top:1px solid var(--line)}
code{padding:8px 12px;border-radius:6px;background:var(--well);color:var(--ink);font:13px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace}
form{display:flex;flex-direction:column;gap:12px}
input{width:100%;min-height:44px;padding:0 12px;border:1px solid var(--edge);border-radius:8px;color:var(--ink);background:var(--card);font:16px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;text-transform:uppercase;letter-spacing:.08em}
input::placeholder{color:var(--muted);opacity:.7}
button{align-self:flex-start;min-height:36px;padding:0 16px;border:0;border-radius:8px;font:inherit;font-weight:500;color:var(--ground);background:var(--strong);cursor:pointer;-webkit-tap-highlight-color:transparent}
button:disabled{opacity:.6;cursor:default}
input:focus-visible,button:focus-visible{outline:2px solid var(--ink);outline-offset:2px}
#error{color:var(--bad)}
@media (max-width:767px){button{align-self:stretch;min-height:44px}}
@media (min-width:768px){main{padding-top:12vh}}
</style>
<script nonce="${nonce}">
try {
  const mode = localStorage.getItem('theme') || 'dark', dark = mode === 'system' ? matchMedia('(prefers-color-scheme: dark)').matches : mode === 'dark';
  document.documentElement.classList.toggle('dark', dark);
  if (!dark) document.querySelector('meta[name="theme-color"]').content = '#f2f0ed';
} catch {}
</script></head>
<body>
<header><svg viewBox="0.9 0.9 14.2 14.2" aria-hidden="true"><circle cx="8" cy="8" r="6.5" pathLength="100"/></svg>Ringmaster</header>
<main data-pair-page>
<div id="wait" role="status" hidden><h1>Approving this ${dev}…</h1></div>
<h1 class="ask">This ${dev} isn’t approved</h1>
<p class="ask lead">Run ringmaster phone on ${where} and ${desk ? "type its code here" : "scan its code"}. Each ${dev} is approved once.</p>
<p class="ask" id="error" role="alert" hidden></p>
<ol class="ask">
<li><h2>On ${where}, run this</h2><code>ringmaster phone</code></li>
<li><h2>${desk ? "Type" : "Scan"} the code it shows</h2><p id="scan">${desk ? "It’s printed under the QR code" : `Use this ${dev}’s camera`}. The code works once, for ten minutes.</p><p id="app" hidden>Here in the Home Screen app, type the code instead: a scanned one opens in the browser, which is approved on its own.</p></li>
</ol>
<form class="ask"><label for="code">${desk ? "The code" : "Or type the code"}</label><input id="code" name="code" placeholder="ABCD-EFGH" maxlength="12" autocomplete="off" autocapitalize="characters" autocorrect="off" spellcheck="false" enterkeyhint="go" required><button>Approve this ${dev}</button></form>
</main>
<script nonce="${nonce}">
const $ = (id) => document.getElementById(id), asks = document.querySelectorAll('.ask'), form = document.querySelector('form'), error = $('error');
const show = (waiting) => { $('wait').hidden = !waiting; asks.forEach(e => { e.hidden = waiting || (e === error && !error.textContent); }); };
const failed = (why) => { error.textContent = why; show(false); };
const paired = location.pathname === '/pair', code = location.hash.slice(1);
/** The notifications this browser has on already: they're this device's from now on, and go with it when it is removed. */
const alerts = async () => { try { return (await (await navigator.serviceWorker.getRegistration()).pushManager.getSubscription()).toJSON(); } catch { return undefined; } };
async function approve(code) {
  $('code').value = code; // a scanned one too: still there to send again when the board doesn't answer
  error.textContent = '';
  show(true);
  let r, v;
  try {
    r = await fetch('/api/pair', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, subscription: await alerts(), touch: navigator.maxTouchPoints > 1 }) });
    v = await r.json();
  } catch { return failed('The board didn’t answer. Check that this ${dev} is online and Tailscale is on, then try again.'); }
  if (!r.ok) return failed(v.error);
  if (paired) location.replace('/'); else location.reload();
}
form.addEventListener('submit', (e) => { e.preventDefault(); approve($('code').value); });
if (navigator.standalone === true) { $('scan').hidden = true; $('app').hidden = false; }
addEventListener('hashchange', () => location.reload()); // another code, scanned into this tab
if (paired && !code) location.replace('/');
else if (paired) { history.replaceState(null, '', '/pair'); approve(code); }
</script>
</body></html>`;
};
