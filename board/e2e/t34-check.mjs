#!/usr/bin/env node
// T34: the Releases tab's count and kind on the sample preview, against main's header. AFTER is this branch's sample
// build, BEFORE main's. At 1440 (the header's tab) and 402 (the More menu's Releases entry), dark and light, with
// ?unreleased=12 (minor), ?unreleased=fixes (patch) and ?unreleased=none (hidden). PASS/FAIL per check (AFTER only);
// captures into <out>/<name>-<label>-<mode>-<after|before>.png.
// On the PC (a browser), through t34.sh:  node e2e/t34-check.mjs <out> <after dist> <before dist>
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const [outArg, afterDir, beforeDir] = process.argv.slice(2);
const out = path.resolve(outArg ?? 't34-out');
fs.mkdirSync(out, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png' };
const serve = async (dist) => {
  dist = path.resolve(dist);
  const server = http.createServer((req, res) => {
    const f = path.join(dist, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/$/, '/index.html'));
    if (!f.startsWith(dist) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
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
const WANT = {
  '12': { count: '12', kind: 'minor', title: /^12 unreleased: 8 features, 4 fixes; the next release is a minor \(v0\.4\.0\)$/ },
  fixes: { count: '3', kind: 'patch', title: /^3 unreleased: 3 fixes; the next release is a patch \(v0\.3\.2\)$/ },
  none: null,
};
const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  for (const [label, viewport, phone] of [['desktop', { width: 1440, height: 900 }, false], ['phone', { width: 402, height: 874 }, true]]) {
    for (const mode of ['dark', 'light']) {
      for (const kind of ['after', 'before']) {
        const check = (n, ok, got) => { if (kind === 'after') results.push(`${ok ? 'PASS' : 'FAIL'} ${label} ${mode}: ${n}${ok || got === undefined ? '' : ' (got ' + JSON.stringify(got).slice(0, 300) + ')'}`); };
        const shot = (name) => `${out}/${name}-${label}-${mode}-${kind}.png`;
        const ctx = await b.newContext({ viewport, ...(phone ? { deviceScaleFactor: 3, isMobile: true, hasTouch: true } : {}) });
        const p = await ctx.newPage();
        const errors = []; p.on('pageerror', e => errors.push(e.message));
        for (const q of ['12', 'fixes', 'none']) {
          await p.goto(sites[kind].base + `?mode=${mode}&unreleased=${q}`, { waitUntil: 'networkidle' }); await pause(1300);
          let scope = p.locator('header').first();
          if (phone) {
            await p.getByRole('button', { name: 'More' }).tap(); await pause(500);
            scope = p.locator('button', { hasText: /^Releases/ });
            await p.screenshot({ path: shot(`menu-${q}`) });
          } else await scope.screenshot({ path: shot(`header-${q}`) });
          const tag = p.locator('[data-next-release]');
          const want = WANT[q];
          if (!want) { check(`unreleased=${q}: no count or pill`, (await tag.count()) === 0); continue; }
          const n = await tag.count();
          check(`unreleased=${q}: one count and pill in the ${phone ? 'Releases menu entry' : 'tab'}`, n === 1 && (await scope.locator('[data-next-release]').count()) === 1, n);
          if (n !== 1) continue;
          const got = { count: await tag.locator('.count').innerText(), kind: await tag.locator('.kind').innerText(), title: await tag.getAttribute('title') };
          check(`…reads ${want.count} · ${want.kind}`, got.count === want.count && got.kind === want.kind, got);
          const name = await (phone ? p.getByRole('button', { name: /^Releases/ }) : p.getByRole('tab', { name: /^Releases/ })).first().getAttribute('aria-label');
          check('…its accessible name is "Releases, " and the title', name === 'Releases, ' + got.title, name);
          check('…with its title naming features, fixes and the next version', want.title.test(got.title ?? ''), got.title);
        }
        check('no page errors', errors.length === 0, errors);
        await ctx.close();
      }
    }
  }
  // T66: the count's size and its figure's place, at 2x. The figure's ink is read from the badge's own pixels (in the
  // page, on a canvas, from the crop: an element screenshot of it came back misplaced on desktop): its rows nearer the
  // text colour than the fill, inside the badge's rounded shape. Height 16
  // (the pill's), the ink's room above and below equal within 1 CSS px, and the word, the count and the pill on one
  // centre line (the word's: its text box, which for Inter is centred on the capitals). One figure (8, written over the
  // sample's 2) and two (12). Crops into <out>/t66-<label>-<mode>-<8|12>-<after|before>.png; a 1024 header too.
  const ink = async (p, png, at) => p.evaluate(async ({ data, fg, bg, at }) => {
    const img = await createImageBitmap(await (await fetch('data:image/png;base64,' + data)).blob());
    const c = new OffscreenCanvas(img.width, img.height), g = c.getContext('2d'); g.drawImage(img, 0, 0);
    const px = g.getImageData(0, 0, img.width, img.height).data, rgb = s => s.match(/[\d.]+/g).slice(0, 3).map(Number);
    const [f, k] = [rgb(fg), rgb(bg)], d = (i, q) => Math.hypot(px[i] - q[0], px[i + 1] - q[1], px[i + 2] - q[2]);
    // the badge's box in the crop's device pixels
    const { x: X, y: Y, w: W, h: H } = at, r = H / 2 - 1.5, rows = [];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const cx = Math.min(Math.max(x + 0.5, H / 2), W - H / 2); // inside the stadium, a pixel in from its edge
      if (Math.hypot(x + 0.5 - cx, y + 0.5 - H / 2) > r) continue;
      const i = ((Math.round(Y) + y) * img.width + Math.round(X) + x) * 4;
      if (d(i, f) < d(i, k)) { rows.push(y); break; }
    }
    return rows.length ? { above: rows[0], below: H - 1 - rows.at(-1), H } : null;
  }, { data: png.toString('base64'), at, ...await p.locator('[data-next-release] .count').evaluate(e => ({ fg: getComputedStyle(e).color, bg: getComputedStyle(e).backgroundColor })) });
  for (const [label, viewport, phone] of [['desktop', { width: 1440, height: 900 }, false], ['phone', { width: 402, height: 874 }, true]]) {
    for (const mode of ['dark', 'light']) {
      for (const kind of ['after', 'before']) {
        const check = (n, ok, got) => { if (kind === 'after') results.push(`${ok ? 'PASS' : 'FAIL'} t66 ${label} ${mode}: ${n}${ok || got === undefined ? '' : ' (got ' + JSON.stringify(got) + ')'}`); };
        const ctx = await b.newContext({ viewport, deviceScaleFactor: 2, ...(phone ? { isMobile: true, hasTouch: true } : {}) });
        const p = await ctx.newPage();
        for (const [n, q] of [['8', ''], ['12', '12']]) {
          await p.goto(sites[kind].base + `?mode=${mode}${q ? '&unreleased=' + q : ''}`, { waitUntil: 'networkidle' }); await pause(1300);
          if (phone) { await p.getByRole('button', { name: 'More' }).tap(); await pause(700); }
          const tag = p.locator('[data-next-release]').first(), count = tag.locator('.count');
          if (n === '8') await count.evaluate(e => { e.textContent = '8'; });
          await pause(100);
          const m = await tag.evaluate(t => {
            const word = [...t.parentElement.childNodes].map(n => n.nodeType === 3 ? n : n.nodeName === 'SPAN' && !n.hasAttribute('data-next-release') ? n.firstChild : null).find(n => n && /Releases/.test(n.textContent));
            const rg = document.createRange(); rg.selectNodeContents(word);
            const w = rg.getBoundingClientRect(), c = t.querySelector('.count').getBoundingClientRect(), k = t.querySelector('.kind').getBoundingClientRect();
            const mid = r => r.top + r.height / 2;
            const clip = { x: Math.floor(w.left - 8), y: Math.floor(Math.min(w.top, c.top, k.top) - 8), width: Math.ceil(k.right - w.left + 16), height: Math.ceil(Math.max(w.height, c.height, k.height) + 16) };
            return { h: c.height, w: c.width, word: mid(w), count: mid(c), kind: mid(k), clip, at: { x: (c.left - clip.x) * 2, y: (c.top - clip.y) * 2, w: Math.round(c.width * 2), h: Math.round(c.height * 2) } };
          });
          const i = await ink(p, await p.screenshot({ path: `${out}/t66-${label}-${mode}-${n}-${kind}.png`, clip: m.clip }), m.at);
          const room = i && { above: i.above / 2, below: i.below / 2 };
          results.push(`INFO t66 ${label} ${mode} ${n} ${kind}: badge ${m.w}x${m.h}, ink room above ${room?.above} below ${room?.below} (css px), centres word ${m.word.toFixed(2)} count ${m.count.toFixed(2)} pill ${m.kind.toFixed(2)}`);
          check(`${n}: the count is 16 px tall (the pill's height)`, Math.abs(m.h - 16) <= 0.5, m.h);
          check(`${n}: the figure is centred in it, within 1 px`, !!room && Math.abs(room.above - room.below) <= 1, room);
          check(`${n}: the word, the count and the pill share one centre line, within 1 px`, Math.abs(m.count - m.word) <= 1 && Math.abs(m.kind - m.word) <= 1, m);
        }
        await ctx.close();
      }
    }
  }
  for (const kind of ['after', 'before']) {
    const ctx = await b.newContext({ viewport: { width: 1024, height: 768 }, deviceScaleFactor: 2 }), p = await ctx.newPage();
    for (const mode of ['dark', 'light']) {
      await p.goto(sites[kind].base + `?mode=${mode}`, { waitUntil: 'networkidle' }); await pause(1300);
      await p.screenshot({ path: `${out}/t66-header1024-${mode}-${kind}.png`, clip: { x: 0, y: 0, width: 1024, height: 48 } });
    }
    await ctx.close();
  }
  // the crops side by side, before | after, one sheet (t66-sheet.png), the 1024 headers under them
  {
    const img = f => `<img src="data:image/png;base64,${fs.readFileSync(`${out}/${f}`).toString('base64')}">`;
    const rows = ['desktop', 'phone'].flatMap(l => ['dark', 'light'].flatMap(m => ['8', '12'].map(n => `<tr><th>${l} ${m} ${n}</th><td>${img(`t66-${l}-${m}-${n}-before.png`)}</td><td>${img(`t66-${l}-${m}-${n}-after.png`)}</td></tr>`)));
    const heads = ['dark', 'light'].flatMap(m => ['before', 'after'].map(k => `<p>1024 ${m}, ${k}</p>${img(`t66-header1024-${m}-${k}.png`)}`));
    const ctx = await b.newContext({ viewport: { width: 2100, height: 800 } }), p = await ctx.newPage();
    await p.setContent(`<style>body{font:14px sans-serif;background:#888;margin:16px}td,th{padding:6px 12px;text-align:left;vertical-align:middle}img{display:block}</style>
      <table><tr><th></th><th>before (main)</th><th>after</th></tr>${rows.join('')}</table>${heads.join('')}`);
    await p.screenshot({ path: `${out}/t66-sheet.png`, fullPage: true });
    await ctx.close();
  }
} finally { await b.close(); sites.after.server.close(); sites.before.server.close(); }
console.log(results.join('\n'));
process.exit(results.some(r => r.startsWith('FAIL')) ? 1 : 0);
