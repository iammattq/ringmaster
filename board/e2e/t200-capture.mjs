#!/usr/bin/env node
// T200: an SVG on an idea. On the fixture server (the real server's upload rules, core/board/actions.mjs), at 1440 x 900
// light (mouse) and 402 x 874 dark (touch): New idea, an SVG picked with Add image (a hostile one: a <script>, an onload
// handler and an external <image>, each aimed at a tracker this script runs), a second SVG pasted; the dialog; Add; the
// idea's card; its dialog again and the first image full size (a new tab on desktop, the viewer on the phone).
// Main refuses the SVG, so its frames show the refusal and the card without images: same script, same frames.
//   node e2e/t200-capture.mjs <base url> <out> <before|after>
// Frames into <out>: dialog-<at>-<tag>.png, card-<at>-<tag>.png, and (after only: main has nothing to open)
// full-<at>-after.png. PASS/FAIL lines; exits non-zero on a FAIL or a page error.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const [baseArg, outArg, tag] = process.argv.slice(2);
if (!baseArg || !outArg || !['before', 'after'].includes(tag)) { console.error('usage: t200-capture.mjs <base url> <out> <before|after>'); process.exit(2); }
const base = baseArg.endsWith('/') ? baseArg : baseArg + '/', out = path.resolve(outArg);
fs.mkdirSync(out, { recursive: true });

// the tracker: any request the SVG manages to make lands here
const hits = [];
const tracker = http.createServer((req, res) => { hits.push(req.url); res.writeHead(204, { 'access-control-allow-origin': '*' }); res.end(); }).listen(0, '127.0.0.1');
await new Promise(r => tracker.once('listening', r));
const T = `http://127.0.0.1:${tracker.address().port}`;
const HOSTILE = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200" viewBox="0 0 320 200" onload="fetch('${T}/onload')">
  <script>fetch('${T}/script'); document.documentElement.setAttribute('data-ran', '1')</script>
  <rect width="320" height="200" rx="16" fill="#2a7"/>
  <circle cx="80" cy="100" r="44" fill="#fff" opacity="0.9"/>
  <text x="140" y="116" font-family="sans-serif" font-size="44" fill="#fff">logo</text>
  <image href="${T}/image.png" x="0" y="0" width="10" height="10"/>
</svg>
`;
const PLAIN = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200" viewBox="0 0 200 200"><rect width="200" height="200" fill="#36c"/><path d="M40 160 L100 40 L160 160 Z" fill="#fc3"/></svg>`;

const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
const STILL = '*, *::before, *::after { animation: none !important; transition: none !important; caret-color: transparent !important; }';
const results = [], errors = [];

const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  for (const [at, w, h, phone, mode] of [['1440-light', 1440, 900, false, 'light'], ['402-dark', 402, 874, true, 'dark']]) {
    const check = (n, ok, got) => results.push(`${ok ? 'PASS' : 'FAIL'} ${tag} ${at}: ${n}${ok || got === undefined ? '' : ' (got ' + JSON.stringify(got).slice(0, 300) + ')'}`);
    const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, colorScheme: mode, ...(phone ? { isMobile: true, hasTouch: true } : {}) });
    // what the browser itself says of any request toward the tracker: a CSP block shows here as a failed request that
    // never reaches the tracker; one that ends in a response reached it
    const asked = [];
    ctx.on('requestfailed', r => { if (r.url().startsWith(T)) asked.push(`${r.url().slice(T.length)} failed: ${r.failure()?.errorText}`); });
    ctx.on('requestfinished', r => { if (r.url().startsWith(T)) asked.push(`${r.url().slice(T.length)} answered`); });
    const p = await ctx.newPage();
    p.on('pageerror', e => errors.push(`${tag} ${at}: ${e.message}`));
    const tap = async l => { if (phone) { const r = await l.boundingBox(); await p.touchscreen.tap(r.x + r.width / 2, r.y + r.height / 2); } else await l.click(); };
    const dialog = p.getByRole('dialog');
    const thumbs = () => dialog.getByRole('list', { name: 'Images' }).locator('img');
    const alertText = async () => ((await dialog.getByRole('alert').count()) ? (await dialog.getByRole('alert').innerText()) : '');
    // the whole viewport, not a clip around the dialog: it centres itself, so a shorter one (main's, with no
    // thumbnails) would frame a different slice of the board behind it
    const shotDialog = async name => { await p.screenshot({ path: `${out}/${name}-${at}-${tag}.png` }); };
    const before = hits.length, TEXT = `A new logo for the header (${w})`;

    await p.goto(base + `?mode=${mode}`, { waitUntil: 'networkidle' }); await p.addStyleTag({ content: STILL }); await pause(1300);
    await tap(p.getByRole('button', { name: /^New idea/ }).filter({ visible: true }).first()); await pause(1000);
    await dialog.getByLabel('Idea').fill(TEXT);
    // picked: Add image's input, as the file picker hands it over
    await dialog.locator('input[type="file"]').setInputFiles([{ name: 'logo.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(HOSTILE) }]); await pause(1000);
    // pasted: a file on the clipboard, as Ctrl+V of a copied .svg gives it
    await p.evaluate(svg => {
      const dt = new DataTransfer(); dt.items.add(new File([svg], 'shape.svg', { type: 'image/svg+xml' }));
      document.querySelector('[role="dialog"] textarea').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    }, PLAIN); await pause(1000);
    await p.evaluate(() => document.activeElement?.blur()); await pause(200);
    const n = await thumbs().count(), note = await alertText();
    results.push(`INFO ${tag} ${at}: thumbnails ${n}; note "${note}"`);
    if (tag === 'after') {
      check('the picked and the pasted SVG both attach as thumbnails', n === 2, n);
      check('…and both render (natural width > 0)', (await thumbs().evaluateAll(is => is.every(i => i.complete && i.naturalWidth > 0))), null);
      check('…with no refusal', note === '', note);
    } else check("main refuses the SVG, saying so", n === 0 && /PNG, JPEG or WebP/.test(note), note);
    await shotDialog('dialog');

    await dialog.getByRole('button', { name: 'Add', exact: true }).click(); await pause(1300);
    const card = p.locator('[role="list"][aria-label="Ideas"] > [role="listitem"]', { hasText: TEXT }).first();
    await card.scrollIntoViewIfNeeded(); await pause(300);
    const cardText = await card.innerText();
    if (tag === 'after') check('the card says "2 images"', cardText.includes('2 images'), cardText);
    await card.screenshot({ path: `${out}/card-${at}-${tag}.png` });

    if (tag === 'after') {
      const todo = (await (await fetch(base + 'api/state')).json()).todo.find(t => t.text === TEXT);
      check('the idea keeps two .svg attachments', todo?.images?.length === 2 && todo.images.every(i => /^attachments\/[a-z0-9-]+\.svg$/.test(i)), todo);
      const got = await fetch(base + 'api/attachment?path=' + encodeURIComponent(todo.images[0]));
      check('the attachment is served as image/svg+xml with nosniff and the CSP', got.headers.get('content-type') === 'image/svg+xml' && got.headers.get('x-content-type-options') === 'nosniff'
        && got.headers.get('content-security-policy') === "default-src 'none'; style-src 'unsafe-inline'; sandbox", Object.fromEntries(got.headers));
      check('…kept as uploaded (not cleaned)', (await got.text()) === HOSTILE, null);

      await tap(card.locator('[data-card-title]')); await pause(1100);
      check("the idea's dialog shows both thumbnails", (await thumbs().count()) === 2, await thumbs().count());
      const thumb = dialog.locator('[data-thumb]').first();
      if (phone) {
        await tap(thumb); await pause(1000);
        const viewer = p.locator('[data-image-viewer]');
        check('a tap opens the full image in the viewer', (await viewer.count()) > 0 && await viewer.locator('img').first().evaluate(i => i.complete && i.naturalWidth > 0), null);
        await p.screenshot({ path: `${out}/full-${at}-after.png` });
      } else {
        check('the thumbnail opens in a new tab', (await thumb.getAttribute('target')) === '_blank', null);
        const [tab] = await Promise.all([ctx.waitForEvent('page'), thumb.click()]);
        await tab.waitForLoadState('load'); await pause(800);
        check('the new tab is the SVG itself', tab.url().includes('/api/attachment'), tab.url());
        check('…and its script did not run there', (await tab.evaluate(() => document.documentElement.getAttribute('data-ran')).catch(() => null)) === null, null);
        await tab.screenshot({ path: `${out}/full-${at}-after.png` });
        await tab.close();
      }
      await pause(500);
      if (asked.length) results.push(`INFO after ${at}: the browser's own requests toward the tracker: ${asked.join('; ')}`);
      check('the SVG fetched nothing (no onload, script or <image> request reached the tracker)', hits.length === before, hits.slice(before));
      check('…and the browser answered none of its requests (any it began, it blocked)', !asked.some(a => a.endsWith('answered')), asked);
    }
    await ctx.close();
  }
  // the tracker works: a request the page makes on purpose lands
  const ctl = hits.length;
  await fetch(T + '/control');
  results.push(`${hits.length === ctl + 1 ? 'PASS' : 'FAIL'} ${tag}: the tracker counts a request (control)`);
  results.push(`${errors.length ? 'FAIL' : 'PASS'} ${tag}: no page errors${errors.length ? ' (' + errors.join('; ').slice(0, 300) + ')' : ''}`);
} finally { await b.close(); tracker.close(); }
console.log(results.join('\n'));
process.exit(results.some(r => r.startsWith('FAIL')) ? 1 : 0);
