// The page at /join (T987): the line to paste, for a computer that isn't an approved device and doesn't become one here.
// One of the two addresses such a computer can open. Nothing to load, like the pairing page (core/board/pair-page.mjs),
// whose look and headers it shares.
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The new computer's system: what the address says, else what its browser does. */
export const systemFor = (asked, ua) => /^(linux|mac)$/.test(asked ?? "") ? asked : /Macintosh/.test(String(ua ?? "")) ? "mac" : "linux";

/** The page: `line` to paste on a `system` computer, or without one that there is none now. */
export const joinPage = ({ nonce, studio, system, line }) => {
  const mac = system === "mac", name = esc(studio);
  return `<!doctype html>
<html lang="en-CA" class="dark"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#0e0d09"><title>Add a computer to ${name}</title>
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<style>
:root{color-scheme:light;--ground:#f2f0ed;--card:#fcfaf8;--strong:#0e0d09;--ink:#24221d;--muted:#4b4943;--line:#e5e3de}
.dark{color-scheme:dark;--ground:#0e0d09;--card:#24221d;--strong:#fffbf4;--ink:#fdf7ea;--muted:#cec6b5;--line:#3d3a35}
*{box-sizing:border-box}
[hidden]{display:none!important}
html,body{margin:0;background:var(--ground);color:var(--ink)}
body{min-height:100vh;min-height:100dvh;font:14px/1.45 Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;-webkit-font-smoothing:antialiased;-webkit-text-size-adjust:100%}
header{display:flex;align-items:center;height:56px;padding:0 24px;margin-top:env(safe-area-inset-top);font-size:16px;font-weight:600}
main{max-width:640px;margin:0 auto;padding:8px 24px calc(24px + env(safe-area-inset-bottom));display:flex;flex-direction:column;gap:24px}
h1,p{margin:0}
h1{font-size:24px;line-height:1.25;font-weight:600;letter-spacing:-.01em;text-wrap:balance;color:var(--strong)}
p{color:var(--muted);text-wrap:pretty}
a{color:var(--ink)}
.lead{font-size:16px;line-height:1.5;margin-top:-12px}
pre{margin:0;padding:16px;border-radius:8px;background:var(--card);box-shadow:inset 0 0 0 1px var(--line);font:13px/1.6 ui-monospace,SFMono-Regular,Menlo,monospace;white-space:pre-wrap;overflow-wrap:anywhere}
button{align-self:flex-start;min-height:36px;padding:0 16px;border:0;border-radius:8px;font:inherit;font-weight:500;color:var(--ground);background:var(--strong);cursor:pointer;-webkit-tap-highlight-color:transparent}
button:focus-visible,a:focus-visible{outline:2px solid var(--ink);outline-offset:2px}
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
<header>Ringmaster</header>
${line ? `<main data-join-page>
<h1>Add this computer to ${name}</h1>
<p class="lead">Paste this in a terminal on this ${mac ? "Mac" : "Linux computer"}. It says what it will change and asks before it starts.</p>
<pre id="line">${esc(line)}</pre>
<button id="copy" type="button">Copy the line</button>
<p>Then it shows a code. Type that on your board to approve this computer.</p>
<p>If the terminal says FAILED, nothing ran: copy the line again. If it fails twice, don’t add this computer yet.</p>
<p>${mac ? `Is this a Linux computer? <a href="/join?for=linux">Get the line for Linux</a>` : `Is this a Mac? <a href="/join?for=mac">Get the line for a Mac</a>`}</p>
</main>
<script nonce="${nonce}">
const button = document.getElementById('copy');
button.onclick = () => navigator.clipboard.writeText(document.getElementById('line').textContent).then(() => { button.textContent = 'Copied'; }, () => {
  getSelection().selectAllChildren(document.getElementById('line')); button.textContent = 'Press Ctrl+C or ⌘C';
});
</script>` : `<main data-join-page>
<h1>${name} can’t add a computer right now</h1>
<p class="lead">On your board, open Settings, then Computers, and press Add a computer. It says what to fix.</p>
</main>`}
</body></html>`;
};
