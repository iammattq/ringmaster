#!/usr/bin/env node
// T140: the thinking mark where the board waits on the PM, captured on the sample build: desktop 1440 and the phone at
// 402, dark and light. Each mark is held at one moment of its loop (T140_AT ms, default 700: the dots mid-turn) so the
// shots show it at work. Per size and mode: the board (?questions&assess: T10 Assessing…, Q4 waiting; the phone on its
// Ideas page), Q4's dialog (Waiting for the PM), Make an idea's Writing… (Q3), and the release dialog's Releasing…
// (?unreleased=15&release, Release then Release: the preview has no PM, so it stays releasing); and a close shot of
// each line with its mark. The page's errors fail it.
// Run by t140-pc.sh: node e2e/t140-capture.mjs <dist> <out>
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const [dist, outArg] = process.argv.slice(2);
if (!dist || !outArg) { console.error('usage: t140-capture.mjs <dist> <out>'); process.exit(2); }
const out = path.resolve(outArg);
fs.mkdirSync(out, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.svg': 'image/svg+xml' };
const root = path.resolve(dist);
const server = http.createServer((req, res) => {
  const f = path.join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/$/, '/index.html'));
  if (!f.startsWith(root) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
}).listen(0, '127.0.0.1');
await new Promise(r => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}/`;
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const pause = ms => new Promise(r => setTimeout(r, ms));
const AT = Number(process.env.T140_AT ?? 700);
const results = [], errors = [];
const b = await chromium.launch({ executablePath: exe, headless: true });

for (const [size, viewport, phone] of [['desktop1440', { width: 1440, height: 900 }, false], ['phone402', { width: 402, height: 874 }, true]]) {
  for (const mode of ['dark', 'light']) {
    const tag = `${size}-${mode}`;
    const ctx = await b.newContext({ viewport, ...(phone ? { deviceScaleFactor: 3, isMobile: true, hasTouch: true } : { deviceScaleFactor: 2 }) });
    const p = await ctx.newPage(); p.on('pageerror', e => errors.push(`${tag}: ${e.message}`));
    const press = async l => { await l.scrollIntoViewIfNeeded(); const r = await l.boundingBox(); return phone ? p.touchscreen.tap(r.x + r.width / 2, r.y + r.height / 2) : p.mouse.click(r.x + r.width / 2, r.y + r.height / 2); };
    // every thinking mark held at AT ms into its loop
    const hold = () => p.evaluate(at => { for (const a of document.getAnimations()) if (a.effect?.target?.closest?.('svg[data-thinking]')) { a.pause(); a.currentTime = at; } }, AT);
    const shot = async (name, l) => {
      await hold(); await pause(100);
      const n = await p.locator('svg[data-thinking]').count();
      results.push(`${n ? 'PASS' : 'FAIL'} ${tag} ${name}: ${n} mark(s)`);
      await p.screenshot({ path: `${out}/${tag}-${name}.png` });
      if (l) await l.screenshot({ path: `${out}/${tag}-${name}-close.png` }).catch(e => results.push(`FAIL ${tag} ${name} close shot: ${e.message.split('\n')[0]}`));
    };
    await p.goto(base + `?mode=${mode}&questions&assess`, { waitUntil: 'networkidle' }); await pause(1400);
    if (phone) { await p.getByRole('button', { name: /^Ideas/ }).tap(); await pause(900); }
    const card = id => p.locator(`.card[data-id="${id}"]`).first();
    await shot('board', card('T10'));
    await card('Q4').screenshot({ path: `${out}/${tag}-question-close.png` }).catch(() => {});
    await press(card('Q4').locator('[data-card-title]')); await pause(1100);
    await shot('waiting-dialog', p.locator('[role="dialog"] [data-question-waiting] p').last());
    await p.keyboard.press('Escape'); await pause(1100);
    await press(card('Q3').locator('[data-card-title]')); await pause(1100);
    await press(p.locator('[role="dialog"]').getByRole('button', { name: 'Make an idea' })); await pause(700);
    await shot('writing', p.locator('[data-make-idea="writing"]'));
    await p.keyboard.press('Escape'); await pause(1100);
    await card('Q3').screenshot({ path: `${out}/${tag}-writing-card-close.png` }).catch(() => {});
    await p.goto(base + `?mode=${mode}&unreleased=15&release`, { waitUntil: 'networkidle' }); await pause(1400);
    const dialog = p.getByRole('dialog');
    await press(dialog.getByRole('button', { name: 'Release v0.4.0' })); await pause(450);
    await press(dialog.getByRole('button', { name: 'Release', exact: true })); await pause(900);
    await shot('releasing', dialog.locator('[data-release-actions]'));
    await ctx.close();
  }
}
// for the look: T10's Assessing… card at 1440 light, the moving mark (held at AT) beside the still one (Reduce Motion)
const pair = [];
for (const kind of ['moving', 'still']) {
  const tag = `desktop1440-light-${kind}`;
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, reducedMotion: kind === 'still' ? 'reduce' : 'no-preference' });
  const p = await ctx.newPage(); p.on('pageerror', e => errors.push(`${tag}: ${e.message}`));
  await p.goto(base + '?mode=light&assess', { waitUntil: 'networkidle' }); await pause(1400);
  await p.evaluate(at => { for (const a of document.getAnimations()) if (a.effect?.target?.closest?.('svg[data-thinking]')) { a.pause(); a.currentTime = at; } }, AT);
  await p.mouse.move(0, 0); await pause(100);
  const card = p.locator('.card[data-id="T10"]').first();
  const n = await card.locator(`[data-assess="assessing"] svg[data-thinking="${kind}"]`).count();
  results.push(`${n === 1 ? 'PASS' : 'FAIL'} ${tag}: the ${kind} mark on T10's Assessing…`);
  pair.push((await card.screenshot()).toString('base64'));
  await ctx.close();
}
{
  const p = await b.newPage({ viewport: { width: 1600, height: 600 } });
  const fig = (img, label) => `<figure><img src="data:image/png;base64,${img}"><figcaption>${label}</figcaption></figure>`;
  await p.setContent(`<style>body{margin:0;background:#fff;font:13px system-ui;color:#555} #w{display:flex;gap:32px;padding:24px;width:max-content}
    figure{margin:0;display:flex;flex-direction:column;gap:8px}</style>
    <div id="w">${fig(pair[0], `moving (held at ${AT} ms)`)}${fig(pair[1], 'still (Reduce Motion)')}</div>`);
  await p.evaluate(() => { for (const i of document.images) i.style.width = i.naturalWidth / 2 + 'px'; });
  await p.locator('#w').screenshot({ path: `${out}/desktop1440-light-assessing-moving-vs-still.png`, scale: 'device' });
  await p.close();
}
await b.close(); server.close();
for (const e of errors) results.push('FAIL page error: ' + e);
console.log(results.join('\n'));
process.exit(results.some(r => r.startsWith('FAIL')) ? 1 : 0);
