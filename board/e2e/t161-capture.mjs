#!/usr/bin/env node
// T232 retired T83's standalone band: --rm-top is the safe area alone everywhere, so this script's +2.5rem stand-in and
// its 40 px expectations describe the old rule and no longer match the board (board/e2e/t232-capture.mjs checks the top now).
// T161: the phone's top (no empty band under the status bar). At 402 x 874 with touch and the iPhone's safe area
// (59 px top, 34 bottom: CDP's safe-area override, or a stand-in setting --rm-top when this Chromium has none), in a
// browser tab and standalone (display-mode emulated, or the stand-in adding 2.5rem as board.css does), on each build:
//   node e2e/t161-capture.mjs <out> <label>=<dist> [<label>=<dist> ...]      (T161_THEMES=light,dark; default light)
// Per build, mode, theme and query (the sample; ?bare, the columns empty): the page's height against the screen (the
// page must not scroll when its content is short), scrollY at rest, and the header's top; captures at the top, a little
// scrolled (120 px) and scrolled to the end. Lines into <out>/results.txt; a FAIL when a short page scrolls, or when at
// the top the header isn't right under --rm-top. Exits non-zero on a FAIL or a page error.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const [outArg, ...builds] = process.argv.slice(2);
if (!outArg || !builds.length) { console.error('usage: t161-capture.mjs <out> <label>=<dist> ...'); process.exit(2); }
const out = path.resolve(outArg);
fs.mkdirSync(out, { recursive: true });
const THEMES = (process.env.T161_THEMES ?? 'light').split(',');
const QUERIES = { sample: '', bare: '&bare' };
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
const TOP = 59, BOTTOM = 34, STANDALONE = 40;

const measure = p => p.evaluate(() => {
  const se = document.scrollingElement, h = document.querySelector('#root header');
  const strip = document.querySelector('[data-column-strip]'), work = document.querySelector('section[aria-label="Your work"]');
  const root = document.querySelector('#root > *');
  const top = parseFloat(getComputedStyle(document.body).getPropertyValue('--rm-top')) || 0;
  return {
    docH: se.scrollHeight, inner: innerHeight, scrollY: Math.round(scrollY), rmTop: getComputedStyle(h ?? document.body).paddingTop, top,
    header: h ? Math.round(h.getBoundingClientRect().top) : null,
    phoneH: root ? Math.round(root.getBoundingClientRect().height) : null,
    strip: strip ? Math.round(strip.getBoundingClientRect().height) : null,
    work: work ? Math.round(work.getBoundingClientRect().top) : null,
    standalone: matchMedia('(display-mode: standalone)').matches,
  };
});

const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  for (const arg of builds) {
    const [label, dist] = arg.split('=');
    const { server, base } = await serve(path.resolve(dist));
    try {
      for (const mode of ['tab', 'standalone']) for (const theme of THEMES) for (const [qn, q] of Object.entries(QUERIES)) {
        const ctx = await b.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: theme });
        const p = await ctx.newPage();
        p.on('pageerror', e => errors.push(`${label} ${mode} ${theme} ${qn}: ${e.message}`));
        const cdp = await ctx.newCDPSession(p);
        let safe = true;
        try { await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: TOP, bottom: BOTTOM } }); } catch { safe = false; }
        let disp = mode === 'standalone';
        if (disp) try { await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'display-mode', value: 'standalone' }] }); } catch { disp = false; }
        await p.goto(`${base}?mode=${theme}${q}`, { waitUntil: 'networkidle' });
        const real = await p.evaluate(() => matchMedia('(display-mode: standalone)').matches);
        if (!safe || (mode === 'standalone' && !real)) {
          const v = `${TOP}px${mode === 'standalone' ? ' + 2.5rem' : ''}`;
          await p.addStyleTag({ content: `.rmb { --rm-top: calc(${v}) !important; --rm-bottom: ${BOTTOM}px !important; }` });
        }
        await pause(1500);
        const m = await measure(p);
        const tag = `${label} ${mode} ${theme} ${qn}${safe ? '' : ' (safe area by stand-in)'}${mode === 'standalone' && !real ? ' (standalone by stand-in)' : ''}`;
        const short = m.docH <= m.inner + 1;
        const expectTop = mode === 'standalone' ? TOP + STANDALONE : TOP;
        log(`${tag}: page ${m.docH} / screen ${m.inner} (phone ${m.phoneH}, strip ${m.strip}), scrollY ${m.scrollY}, header top ${m.header} pad ${m.rmTop}, Your work top ${m.work}`);
        if (qn === 'bare' && !short) { failed = true; log(`FAIL ${tag}: a short page scrolls by ${m.docH - m.inner}px`); }
        if (m.header !== 0 || parseFloat(m.rmTop) !== expectTop) { failed = true; log(`FAIL ${tag}: at the top the header isn't at 0 with ${expectTop}px padding`); }
        const shot = `${out}/${label}-402-${mode}-${theme}-${qn}`;
        await p.screenshot({ path: `${shot}-top.png` });
        await p.evaluate(() => scrollTo(0, 120)); await pause(400);
        await p.screenshot({ path: `${shot}-scrolled.png` });
        await p.evaluate(() => scrollTo(0, 1e6)); await pause(400);
        const end = await p.evaluate(() => Math.round(scrollY));
        log(`  ${tag}: scrolled to the end at ${end}`);
        await p.screenshot({ path: `${shot}-end.png` });
        await ctx.close();
      }
      // desktop, for the before/after
      const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'light' });
      const p = await ctx.newPage();
      await p.goto(`${base}?mode=light`, { waitUntil: 'networkidle' }); await pause(1500);
      await p.screenshot({ path: `${out}/${label}-1440-light.png` });
      await ctx.close();
    } finally { server.close(); }
  }
} finally { await b.close(); }
for (const e of errors) log(`FAIL page error ${e}`);
fs.writeFileSync(path.join(out, 'results.txt'), lines.join('\n') + '\n');
process.exit(failed || errors.length ? 1 : 0);
