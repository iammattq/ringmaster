#!/usr/bin/env node
// T54, D-amber: the board's amber stays its own (--rm-amber) after the repin off levain aaede53. Levain T21 changed
// Cobalt Mono's caution hue, and the board must not pick that up. On the sample preview, AFTER (this branch's build)
// against BEFORE (main's), at 1440 and 402, dark and light. Every amber the board draws must compute to --rm-amber:
// For you's icons and counts, the "Asked …" and late "Waiting …" flags, the waiting-on-you stage, and Releases'
// "Breaking" kind, which was levain's caution until T54. PASS/FAIL per check (AFTER only); INFO lines carry each side's
// colours; captures go into <out>/amber-<where>-<label>-<mode>-<after|before>.png.
// On the PC (a browser), through t54-pc.sh:  node e2e/amber-check.mjs <out> <after dist> <before dist>
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { show } from './flow-lib.mjs';

const [outArg, afterDir, beforeDir] = process.argv.slice(2);
const out = path.resolve(outArg ?? 'amber-out');
fs.mkdirSync(out, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.svg': 'image/svg+xml' };
const serve = async (dist) => {
  dist = path.resolve(dist);
  const server = http.createServer((req, res) => {
    const f = path.join(dist, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/$/, '/index.html'));
    if (!f.startsWith(dist) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
  }).listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  return { server, base: `http://127.0.0.1:${server.address().port}/` };
};
const sites = { after: await serve(afterDir), before: await serve(beforeDir) };
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
const results = [];

// the board's ambers, by what draws them (colour is the text colour, or the background for a dot)
const AMBERS = {
  'For you icon': '.ic.st[data-status="you"], .ic.st[data-status="stack-blocks"], .ic.st[data-status="warning"]',
  'For you count': '.count.you',
  'flag (Asked, late Waiting)': '.flag.you',
  'Breaking kind': '[data-kind="breaking"]',
};
// what each found element computes to, against --rm-amber resolved on the body (where the board scopes it)
const read = p => p.evaluate((AMBERS) => {
  const probe = document.createElement('span'); probe.style.color = 'var(--rm-amber)'; document.body.append(probe);
  const amber = getComputedStyle(probe).color; probe.remove();
  const seen = Object.fromEntries(Object.entries(AMBERS).map(([k, sel]) => [k, [...document.querySelectorAll(sel)].filter(e => e.getClientRects().length).map(e => getComputedStyle(e).color)]));
  return { amber, seen };
}, AMBERS);

const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  for (const [label, viewport, phone] of [['desktop', { width: 1440, height: 900 }, false], ['phone', { width: 402, height: 874 }, true]]) {
    for (const mode of ['dark', 'light']) {
      for (const kind of ['after', 'before']) {
        const check = (n, ok, got) => { if (kind === 'after') results.push(`${ok ? 'PASS' : 'FAIL'} ${label} ${mode}: ${n}${ok || got === undefined ? '' : ' (got ' + JSON.stringify(got).slice(0, 400) + ')'}`); };
        const shot = (name) => `${out}/amber-${name}-${label}-${mode}-${kind}.png`;
        const ctx = await b.newContext({ viewport, deviceScaleFactor: 2, ...(phone ? { isMobile: true, hasTouch: true } : {}) });
        const p = await ctx.newPage();
        const errors = []; p.on('pageerror', e => errors.push(e.message));
        const all = {};
        let amber = '';
        const take = r => { amber = r.amber; for (const [k, v] of Object.entries(r.seen)) (all[k] ??= []).push(...v); };

        // the work board: Your work (the pair, For you), In progress (stages, Asked flags), the questions (t69: late ones)
        for (const [where, q] of [['work', 'unreleased=12&pair'], ['questions', 'questions=t69']]) {
          await p.goto(sites[kind].base + `?mode=${mode}&${q}`, { waitUntil: 'networkidle' }); await show(p, 'Kanban'); await pause(1300);
          take(await read(p));
          await p.screenshot({ path: shot(where) });
          if (!phone) await p.screenshot({ path: shot(where + '-full'), fullPage: true });
        }
        // Releases: the unreleased lines, the Breaking one among them (the 23-line sample has it)
        await p.goto(sites[kind].base + `?mode=${mode}&unreleased=23`, { waitUntil: 'networkidle' }); await show(p, 'Kanban'); await pause(1300);
        if (phone) { await p.getByRole('button', { name: 'More' }).tap(); await pause(500); await p.getByRole('button', { name: /^Releases/ }).first().tap(); }
        else await p.getByRole('tab', { name: /^Releases/ }).first().click();
        await pause(1000);
        const brk = p.locator('[data-kind="breaking"]').first();
        if (await brk.count()) { await brk.scrollIntoViewIfNeeded(); await pause(300); }
        take(await read(p));
        await p.screenshot({ path: shot('completed') });

        const off = Object.fromEntries(Object.entries(all).map(([k, v]) => [k, v.filter(c => c !== amber)]));
        results.push(`INFO ${label} ${mode} ${kind}: --rm-amber ${amber}; ` + Object.entries(all).map(([k, v]) => `${k} ${v.length} [${[...new Set(v)].join(' | ')}]`).join('; '));
        check('the sample shows a Breaking line, For you and a flag (something to check)', all['Breaking kind'].length > 0 && all['For you icon'].length > 0 && all['flag (Asked, late Waiting)'].length > 0, Object.fromEntries(Object.entries(all).map(([k, v]) => [k, v.length])));
        for (const k of Object.keys(AMBERS)) check(`every ${k} reads --rm-amber (${amber})`, off[k].length === 0, off[k]);
        check('no page errors', errors.length === 0, errors);
        await ctx.close();
      }
    }
  }
} finally {
  await b.close();
  for (const s of Object.values(sites)) s.server.close();
}
console.log(results.join('\n'));
process.exit(results.some(r => r.startsWith('FAIL')) ? 1 : 0);
