#!/usr/bin/env node
// T232: no gap at the top of the board on the phone, and a startup page that doesn't move while it shows. At 402 with
// touch and the iPhone's safe area (59 top, 34 bottom, CDP's override), in a tab and standalone, light and dark:
//   node e2e/t232-capture.mjs <out> <label>=<dist> [<label>=<dist> ...]      (label: before | after)
// Standalone: Chromium can't be launched from a Home Screen, so it's stood in for: navigator.standalone is true
// (index.html's test), display-mode is emulated where this Chromium can, else a build whose board.css keeps T83's
// standalone rule gets that rule's value (59 px + 2.5rem) as a style. And the phone's launch, from the designer's
// recording: the layout viewport starts a status bar (59 px) short, 402 x 815, and grows to the whole screen (402 x 874)
// a second in; the screen stays 402 x 874.
// 1. The startup page: each frame's mark (its middle) and the page's box from the first frame to its leave, logged; a
//    strip of frames at 200, 700, 1200, 1700 and 2500 ms (<out>/startup-<mode>-<theme>-<ms>-<label>.png).
// 2. The board's top once the startup page has gone: the header's top and padding, the strip over the clock
//    (<out>/board-<mode>-<theme>-<label>.png), and 1440 light and dark (<out>/board-1440-<theme>-<label>.png).
// Lines into <out>/results.txt and the frame logs into <out>/frames-<label>.json. `after` makes FAIL lines (the mark
// moves by more than 1 px, or the header's padding isn't the inset); `before` only logs. Exits non-zero on a FAIL or a
// page error.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const [outArg, ...builds] = process.argv.slice(2);
if (!outArg || !builds.length) { console.error('usage: t232-capture.mjs <out> <label>=<dist> ...'); process.exit(2); }
const out = path.resolve(outArg);
fs.mkdirSync(out, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const serve = async dist => {
  const server = http.createServer((req, res) => {
    const f = path.join(dist, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/$/, '/index.html'));
    if (!f.startsWith(dist) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
  }).listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  return { server, base: `http://127.0.0.1:${server.address().port}/` };
};
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const lines = [], errors = [], pause = ms => new Promise(r => setTimeout(r, ms));
const log = l => { lines.push(l); console.log(l); };
let failed = false;
const fail = (after, l) => { if (after) failed = true; log(`${after ? 'FAIL' : 'note'} ${l}`); };
const W = 402, H = 874, TOP = 59, BOTTOM = 34, SHORT = H - TOP, GROW_AT = 1000, STRIP = [200, 700, 1200, 1700, 2500];
const THEMES = ['light', 'dark'], MODES = ['tab', 'standalone'];

// each frame from the first: the mark's middle, the page's box, the viewport
const FRAMES = () => {
  const rows = (window.__t232 = []);
  const tick = () => {
    const page = document.getElementById('rm-startup'), mark = page?.querySelector('.mark');
    if (page && mark) {
      const m = mark.getBoundingClientRect(), b = page.getBoundingClientRect();
      rows.push({ t: Math.round(performance.now()), mid: +(m.top + m.height / 2).toFixed(1), top: Math.round(b.top), h: Math.round(b.height), inner: innerHeight, screen: screen.height, leaving: page.hasAttribute('data-leaving') });
    }
    if (page || rows.length === 0) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
};
const STANDALONE = () => Object.defineProperty(Navigator.prototype, 'standalone', { get: () => true, configurable: true });

const open = async (b, { mode, theme, viewport }) => {
  const ctx = await b.newContext({ viewport, screen: { width: W, height: H }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: theme });
  const p = await ctx.newPage();
  const cdp = await ctx.newCDPSession(p);
  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: TOP, bottom: BOTTOM } });
  if (mode === 'standalone') {
    await p.addInitScript(STANDALONE);
    try { await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'display-mode', value: 'standalone' }] }); } catch {}
  }
  return { ctx, p };
};

const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  for (const arg of builds) {
    const [label, dist] = arg.split('=');
    const after = label === 'after', frames = {};
    // T83's standalone rule, if this build has it (display-mode stand-in when Chromium can't emulate it)
    const css = fs.readdirSync(path.join(dist, 'assets')).filter(f => f.endsWith('.css')).map(f => fs.readFileSync(path.join(dist, 'assets', f), 'utf8')).join('');
    const t83 = /display-mode:\s*standalone\)\s*and\s*\(orientation:\s*portrait\)\s*\{\s*\.rmb\s*\{\s*--rm-top:/.test(css);
    const { server, base } = await serve(path.resolve(dist));
    try {
      for (const mode of MODES) for (const theme of THEMES) {
        const tag = `${label} ${mode} ${theme}`;
        // 1. the startup page through the launch
        {
          const { ctx, p } = await open(b, { mode, theme, viewport: { width: W, height: mode === 'standalone' ? SHORT : H } });
          p.on('pageerror', e => errors.push(`${tag} startup: ${e.message}`));
          await p.addInitScript(FRAMES);
          const t0 = Date.now();
          await p.goto(`${base}?mode=${theme}`, { waitUntil: 'commit' });
          const app = await p.evaluate(() => document.documentElement.hasAttribute('data-rm-app')).catch(() => false);
          // the launch stand-in: the viewport grows to the whole screen a second in, while the strip is taken
          const grow = mode === 'standalone' ? pause(GROW_AT - (Date.now() - t0)).then(() => p.setViewportSize({ width: W, height: H })) : null;
          for (const ms of STRIP) {
            await pause(Math.max(0, ms - (Date.now() - t0)));
            await p.screenshot({ path: `${out}/startup-${mode}-${theme}-${ms}-${label}.png` }).catch(e => errors.push(`${tag} shot ${ms}: ${e.message}`));
          }
          await grow;
          await p.waitForFunction(() => !document.getElementById('rm-startup'), null, { timeout: 15000 }).catch(() => errors.push(`${tag}: the startup page never left`));
          const rows = await p.evaluate(() => window.__t232 ?? []);
          frames[`${mode}-${theme}`] = rows;
          const shown = rows.filter(r => !r.leaving), mids = shown.map(r => r.mid);
          const move = mids.length ? +(Math.max(...mids) - Math.min(...mids)).toFixed(1) : NaN;
          const first = shown[0], last = shown.at(-1);
          log(`${tag} startup: ${shown.length} frames, mark middle ${first?.mid} → ${last?.mid} (moved ${move}), page top ${first?.top} → ${last?.top}, height ${first?.h} → ${last?.h}, viewport ${first?.inner} → ${last?.inner} (screen ${first?.screen})${mode === 'standalone' ? `, data-rm-app ${app}` : ''}`);
          if (!(move <= 1)) fail(after, `${tag}: the startup page's mark moves by ${move} px while it shows`);
          if (Math.abs((last?.mid ?? 0) - H / 2) > 1) fail(after, `${tag}: the mark's middle settles at ${last?.mid}, not the screen's (${H / 2})`);
          await ctx.close();
        }
        // 2. the board's top
        {
          const { ctx, p } = await open(b, { mode, theme, viewport: { width: W, height: H } });
          p.on('pageerror', e => errors.push(`${tag} board: ${e.message}`));
          await p.goto(`${base}?mode=${theme}`, { waitUntil: 'networkidle' });
          const real = await p.evaluate(() => matchMedia('(display-mode: standalone)').matches);
          const standIn = mode === 'standalone' && !real && t83;
          if (standIn) await p.addStyleTag({ content: `@media (orientation: portrait) { .rmb { --rm-top: calc(${TOP}px + 2.5rem) !important; } }` });
          await p.waitForFunction(() => !document.getElementById('rm-startup') && document.querySelector('#root header'), null, { timeout: 15000 }).catch(() => errors.push(`${tag}: no board`));
          await pause(600);
          const m = await p.evaluate(() => {
            const h = document.querySelector('#root header'), strip = h?.previousElementSibling;
            return { top: Math.round(h.getBoundingClientRect().top), pad: parseFloat(getComputedStyle(h).paddingTop), strip: strip ? Math.round(strip.getBoundingClientRect().height) : null, row: Math.round(h.firstElementChild.getBoundingClientRect().top), scrollY: Math.round(scrollY) };
          });
          log(`${tag} board: header top ${m.top}, padding ${m.pad}, its row at ${m.row}, the strip over the clock ${m.strip}, scrollY ${m.scrollY}${standIn ? ' (standalone rule by stand-in)' : ''}${mode === 'standalone' ? `, display-mode emulated ${real}` : ''}`);
          if (m.top !== 0 || m.pad !== TOP || m.row !== TOP || m.strip !== TOP) fail(after, `${tag}: the header's row isn't right under the inset (${TOP})`);
          await p.screenshot({ path: `${out}/board-${mode}-${theme}-${label}.png`, clip: { x: 0, y: 0, width: W, height: 320 } });
          await ctx.close();
        }
      }
      for (const theme of THEMES) {
        const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: theme });
        const p = await ctx.newPage();
        p.on('pageerror', e => errors.push(`${label} 1440 ${theme}: ${e.message}`));
        await p.goto(`${base}?mode=${theme}`, { waitUntil: 'commit' });
        await pause(1200);
        await p.screenshot({ path: `${out}/startup-1440-${theme}-${label}.png` });
        await p.waitForFunction(() => !document.getElementById('rm-startup'), null, { timeout: 15000 }).catch(() => errors.push(`${label} 1440 ${theme}: the startup page never left`));
        await pause(600);
        await p.screenshot({ path: `${out}/board-1440-${theme}-${label}.png` });
        await ctx.close();
      }
    } finally { server.close(); }
    fs.writeFileSync(path.join(out, `frames-${label}.json`), JSON.stringify(frames));
  }
} finally { await b.close(); }
for (const e of errors) log(`FAIL page error ${e}`);
fs.writeFileSync(path.join(out, 'results.txt'), lines.join('\n') + '\n');
process.exit(failed || errors.length ? 1 : 0);
