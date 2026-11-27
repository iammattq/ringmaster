#!/usr/bin/env node
// T95 (D-T95): a project that waits on the designer shows T76's blue burst in its switcher menu row, the mark's own
// glyph and colour. On the sample preview, at 1440 and 402, dark and light:
//   ?others=waiting: the mark beside the switcher is the burst; open the menu and sample-site's row has the burst in its
//     "you" slot, the mark's colour (the link blue), bursting on the mark's 4 s loop, no amber mark anywhere in the menu;
//     sample-app (the shown project, waiting too in the sample) follows the same rule; red for blocked stays.
//   ?others=working: sample-site waits on nothing, its row has no burst.
// Captures of the header with the menu open (<layout>-<mode>.png) and closed (<layout>-<mode>-closed.png).
// PASS/FAIL per check; exits non-zero on a FAIL or a page error. Run by t95-pc.sh on the PC.
//   node e2e/t95-check.mjs <out> [dist]
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const here = path.dirname(new URL(import.meta.url).pathname);
const out = path.resolve(process.argv[2] ?? 't95-out'), dist = path.resolve(process.argv[3] ?? path.join(here, '..', 'dist-sample'));
fs.mkdirSync(out, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((req, res) => {
  const f = path.join(dist, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/$/, '/index.html'));
  if (!f.startsWith(dist) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
}).listen(0, '127.0.0.1');
await new Promise(r => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}/`;
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const results = [], errors = [], pause = ms => new Promise(r => setTimeout(r, ms));

/** The mark's and each menu row's facts, in the page. */
const read = p => p.evaluate(() => {
  const glyph = g => g && { state: g.dataset.state, colour: getComputedStyle(g).color, rays: g.querySelectorAll('.ray').length,
    dot: getComputedStyle(g.querySelector('.dot')).animationName, ray: getComputedStyle(g.querySelector('.ray')).animationName,
    dur: getComputedStyle(g.querySelector('.ray')).animationDuration, size: Math.round(g.getBoundingClientRect().width) };
  const mark = document.querySelector('header .others');
  const rows = [...document.querySelectorAll('[role="option"]')].map(e => ({
    name: e.dataset.project, burst: glyph(e.querySelector('[data-slot="you"] .others-glyph')),
    amber: !!e.querySelector('svg.st[data-status="you"]'), red: !!e.querySelector('[data-slot="blocked"] svg.st[data-status="blocked"]'),
    label: e.querySelector('.marks')?.getAttribute('aria-label') ?? null,
    redSize: Math.round(e.querySelector('[data-slot="blocked"] svg')?.getBoundingClientRect().width ?? 0),
    youX: e.querySelector('[data-slot="you"]').getBoundingClientRect().left,
  }));
  return { mark: mark && { state: mark.dataset.others, colour: getComputedStyle(mark).color, glyph: glyph(mark.querySelector('[data-state="waiting"]')) }, rows };
});

const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  for (const [layout, viewport, phone] of [['desktop', { width: 1440, height: 900 }, false], ['phone', { width: 402, height: 874 }, true]]) {
    for (const mode of ['dark', 'light']) {
      for (const others of ['waiting', 'working']) {
        const tag = `${layout} ${mode} others=${others}`, check = (n, ok, got) => results.push(`${ok ? 'PASS' : 'FAIL'} ${tag}: ${n}${ok || got === undefined ? '' : ` (got ${JSON.stringify(got)})`}`);
        const ctx = await b.newContext({ viewport, deviceScaleFactor: phone ? 3 : 2, ...(phone ? { isMobile: true, hasTouch: true } : {}) });
        const p = await ctx.newPage(); p.on('pageerror', e => errors.push(`${tag}: ${e.message}`));
        await p.goto(base + `?mode=${mode}&others=${others}`, { waitUntil: 'networkidle' }); await pause(1200);
        const clip = { x: 0, y: 0, width: viewport.width, height: phone ? 260 : 220 };
        if (others === 'waiting') await p.screenshot({ path: `${out}/${layout}-${mode}-closed.png`, clip });
        const name = p.locator('header .switcher-button');
        if (phone) await name.tap(); else await name.click();
        await pause(1000);
        const f = await read(p), site = f.rows.find(r => r.name === 'sample-site'), app = f.rows.find(r => r.name === 'sample-app');
        check('the menu is open with sample-app and sample-site', !!site && !!app, f.rows.map(r => r.name));
        check('no amber "you" mark anywhere in the menu', f.rows.every(r => !r.amber));
        if (others === 'waiting') {
          check('the mark beside the switcher is the burst', f.mark?.state === 'waiting' && !!f.mark.glyph, f.mark);
          check(`sample-site's row has the burst (${site?.burst?.rays} rays), named "${site?.label}"`, site?.burst?.state === 'waiting' && site.burst.rays === 8 && site.label === '1 waiting on you', site);
          check(`…in the mark's colour (${site?.burst?.colour} = ${f.mark?.colour})`, !!site?.burst && site.burst.colour === f.mark?.colour);
          check(`…bursting as the mark does (${site?.burst?.dot} / ${site?.burst?.ray} ${site?.burst?.dur}; the mark ${f.mark?.glyph?.dot} / ${f.mark?.glyph?.ray} ${f.mark?.glyph?.dur})`,
            site?.burst?.dot === 'rm-burst-dot' && site.burst.ray === 'rm-burst-ray' && site.burst.dur === f.mark?.glyph?.dur);
          check(`…the mark's size (${site?.burst?.size} / ${f.mark?.glyph?.size} px), the red mark's slot width beside it (${app?.redSize} px)`, !!site?.burst && Math.abs(site.burst.size - f.mark.glyph.size) <= 1);
          check('sample-app (the shown project, waiting and blocked in the sample) shows the burst and keeps the red mark', !!app?.burst && app.red, app);
          check('the burst lines up in both rows', !!app && !!site && Math.abs(app.youX - site.youX) <= 0.5);
        } else {
          check('sample-site waits on nothing: no burst in its row', !!site && !site.burst, site);
          check('the mark is not the burst', f.mark?.state === 'working', f.mark);
        }
        await p.screenshot({ path: `${out}/${layout}-${mode}${others === 'waiting' ? '' : '-working'}.png`, clip });
        await ctx.close();
      }
    }
  }
} finally { await b.close(); server.close(); }
for (const e of errors) results.push(`FAIL page error: ${e}`);
fs.writeFileSync(path.join(out, 'results.txt'), results.join('\n') + '\n');
console.log(results.join('\n'));
process.exit(results.some(r => r.startsWith('FAIL')) ? 1 : 0);
