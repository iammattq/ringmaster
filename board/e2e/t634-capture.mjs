#!/usr/bin/env node
// T634's before and after on the sample preview (pnpm build:sample): the desktop's Project page without the Features
// list, the Features | Project switch under Your work, and the Features list's resizable edge. The first Active row's title
// is made long (as the designer's own are) so the clamp to two lines shows. At 1440×900 and 1280×800, dark and light:
//   features-<w>-<theme>-<side>.png        Features view at the list's default width
//   features-wide-<w>-<theme>-after.png    the list dragged 200 px wider (to its most): the long title in full (no before)
//   features-edge-hover-1440-<theme>-after.png  the pointer resting on the list's edge: its hover line (no before)
//   project-<w>-<theme>-<side>.png         Project view
//   toggle-<w>-<theme>-<side>.png          the top of the page: the bar, Your work, and (after) the switch's row
// and at 402×874 (phone, touch), dark and light: features-402-… and project-402-… (nothing should change).
//   drag-1440-light-after.webm             the drag, recorded (no before: the edge is new)
// and into <side>.json what was read: the list's width at rest, after the drag, after a reload, after three ArrowRights,
// whether the long title is cut, the Ideas panes in Project view, the switch's place under Your work.
//   node e2e/t634-capture.mjs <dist-sample> <out> <before|after>
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const [distArg, outArg, side] = process.argv.slice(2);
if (!distArg || !outArg || !side) { console.error('usage: t634-capture.mjs <dist-sample> <out> <before|after>'); process.exit(2); }
const dist = path.resolve(distArg), out = path.resolve(outArg);
fs.mkdirSync(out, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((req, res) => {
  const f = path.join(dist, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/$/, '/index.html'));
  if (!f.startsWith(dist) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
}).listen(0, '127.0.0.1');
await new Promise(r => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}/`;
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const pause = ms => new Promise(r => setTimeout(r, ms));

const LONG = 'I’m not seeing the v0.52 and v0.51 release notes on the Releases tab any more, only the tags';
const viewTab = (p, name) => p.locator('[role="tablist"][aria-label="Board"] [role="tab"], [data-view-switch] [role="radio"]').filter({ hasText: new RegExp(`^${name}$`) }).first();
const settle = p => p.waitForFunction(() => { const s = document.querySelector('[data-shape]'); return !s || s.getAttribute('data-view') === s.getAttribute('data-want'); }, null, { timeout: 6000 }).catch(() => {});
/** The first Active row gets the long title (the sample's are all short). */
const FIRST = '[data-ideas="active"] [data-id] .rm-idea-title';
const lengthen = p => p.evaluate(([sel, t]) => { const b = document.querySelector(sel); if (b) b.textContent = t; }, [FIRST, LONG]);
/** What the list reads: its width, the long title cut or whole, the edge's value. */
const readList = p => p.evaluate(() => {
  const pane = document.querySelector('[data-pane="ideas"]'), t = document.querySelector('[data-ideas="active"] [data-id] .rm-idea-title'), e = document.querySelector('[data-ideas-edge]');
  return { width: pane ? Math.round(pane.getBoundingClientRect().width) : null, cut: t ? t.scrollHeight > t.clientHeight + 1 : null,
    chat: Math.round(document.querySelector('[data-pane="chat"]')?.getBoundingClientRect().width ?? 0), edge: e?.getAttribute('aria-valuenow') ?? null };
});

const b = await chromium.launch({ executablePath: exe, headless: true });
let failed = 0;
const record = {};
const CONFIGS = [[1440, 900, false, 'dark'], [1440, 900, false, 'light'], [1280, 800, false, 'dark'], [1280, 800, false, 'light'], [402, 874, true, 'dark'], [402, 874, true, 'light']];
try {
  for (const [w, h, phone, theme] of CONFIGS) {
    const tag = `${w}-${theme}`, r = (record[tag] = {});
    const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, colorScheme: theme, reducedMotion: 'reduce', ...(phone ? { isMobile: true, hasTouch: true } : {}) });
    const p = await ctx.newPage();
    const shot = async (name, o = {}) => { await pause(400); await p.screenshot({ path: path.join(out, `${name}-${tag}-${side}.png`), ...o }); console.log(`saved ${name}-${tag}-${side}`); };
    const open = async search => {
      await p.goto(base + `?mode=${theme}${search}`, { waitUntil: 'networkidle' });
      await p.waitForSelector('#rm-startup', { state: 'detached', timeout: 15_000 }).catch(() => {});
      await p.waitForSelector('[data-shape]', { timeout: 15_000 }); await settle(p); await pause(1200);
    };
    try {
      await open('&tab=idea');
      await lengthen(p); await pause(300);
      r.rest = await readList(p);
      await shot('features');
      if (!phone) {
        // the top of the page, to the grid's top: the bar's tabs (before) or the switch's row (after)
        const top = await p.evaluate(() => Math.ceil((document.querySelector('main[data-shell]')?.getBoundingClientRect().top ?? 200) + 40));
        r.switchUnderWork = await p.evaluate(() => { const s = document.querySelector('[data-view-switch]'), wk = document.querySelector('section[aria-label="Your work"]'); return !!(s && wk && s.getBoundingClientRect().top >= wk.getBoundingClientRect().bottom - 1); });
        r.barTabs = await p.locator('header [role="tab"], header [data-metrics-tab]').allTextContents();
        await shot('toggle', { clip: { x: 0, y: 0, width: w, height: Math.min(h, top) } });
        const edge = p.locator('[data-ideas-edge]');
        if (await edge.count()) {
          const e = await edge.boundingBox(), x = e.x + e.width / 2, y = e.y + 120;
          // the edge's hover line (at 1440 only): the pointer resting on it, before the drag
          if (w === 1440) { await p.mouse.move(x, y); await shot('features-edge-hover'); }
          await p.mouse.move(x, y); await p.mouse.down(); await p.mouse.move(x + 200, y, { steps: 12 }); await p.mouse.up(); await pause(300);
          r.dragged = await readList(p);
          await p.mouse.move(w - 4, h - 4);
          await shot('features-wide');
          await open('&tab=idea'); await lengthen(p);
          r.reloaded = await readList(p);
          await p.locator('[data-ideas-edge]').focus();
          for (const k of ['Home', 'ArrowRight', 'ArrowRight', 'ArrowRight']) await p.keyboard.press(k);
          await pause(200); r.keyed = await readList(p);
          await p.keyboard.press('Home'); await pause(200);
          // focusing the edge (the list's height) scrolled it into view: back to the top, as the before's Project is
          await p.evaluate(() => { document.activeElement?.blur(); scrollTo(0, 0); }); await pause(200);
        }
      }
      // Project view (from the switch, as the designer goes)
      await viewTab(p, 'Project').click(); await settle(p); await pause(1200);
      r.project = await p.evaluate(() => ({ ideasPanes: [...document.querySelectorAll('[data-pane="ideas"]')].filter(e => e.getBoundingClientRect().width > 0).length,
        columns: [...document.querySelectorAll('section[data-column][aria-label]')].filter(e => e.getBoundingClientRect().width > 0).map(e => `${e.getAttribute('aria-label')} ${Math.round(e.getBoundingClientRect().width)}`) }));
      await shot('project');
    } catch (e) { failed++; console.log(`FAIL ${tag}: ${String(e).split('\n')[0]}`); await p.screenshot({ path: path.join(out, `fail-${tag}-${side}.png`) }).catch(() => {}); }
    await ctx.close();
  }
  // the drag, recorded, at its real speed (after only: the edge is new)
  if (side === 'after') {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't634-video-')), size = { width: 1440, height: 900 };
    const ctx = await b.newContext({ viewport: size, colorScheme: 'light', recordVideo: { dir, size } });
    const p = await ctx.newPage();
    await p.goto(base + '?mode=light&tab=idea', { waitUntil: 'networkidle' });
    await p.waitForSelector('#rm-startup', { state: 'detached', timeout: 15_000 }).catch(() => {});
    await settle(p); await pause(1000); await lengthen(p); await pause(500);
    const e = await p.locator('[data-ideas-edge]').boundingBox(), x = e.x + e.width / 2, y = e.y + 120;
    await p.mouse.move(x - 80, y, { steps: 8 }); await p.mouse.move(x, y, { steps: 8 }); await pause(400);
    await p.mouse.down();
    for (let i = 1; i <= 40; i++) { await p.mouse.move(x + i * 5, y); await pause(25); }
    await pause(300);
    for (let i = 1; i <= 20; i++) { await p.mouse.move(x + 200 - i * 4, y); await pause(25); }
    await p.mouse.up(); await pause(800);
    const video = p.video(); await ctx.close();
    fs.copyFileSync(await video.path(), path.join(out, 'drag-1440-light-after.webm'));
    fs.rmSync(dir, { recursive: true, force: true });
    console.log('saved drag-1440-light-after.webm');
  }
} finally { await b.close(); server.close(); }
fs.writeFileSync(path.join(out, `${side}.json`), JSON.stringify(record, null, 1));
for (const [tag, r] of Object.entries(record)) console.log(`${tag} ${side}: ${JSON.stringify(r)}`);
process.exit(failed ? 1 : 0);
