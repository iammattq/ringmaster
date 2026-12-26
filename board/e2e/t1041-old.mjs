// T1041: pages published before, opened from their old addresses on the tree before and on this one, and what each says went wrong.
//   node board/e2e/t1041-old.mjs <root before> <root after> <folder of published pages> <out> chromium|webkit [every nth | name,name…]
// Each page is loaded, left to run, and its first buttons pressed. <out>/<engine>.json has what differs; with names, each
// page's picture on both trees is kept too (<name>-before.png, <name>-after.png).
import fs from 'node:fs';
import path from 'node:path';
import { chromium, webkit } from 'playwright-core';
import { site } from './t1041-site.mjs';

const [before, after, pages, out, engine, which = '1'] = process.argv.slice(2);
const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const all = fs.readdirSync(pages).filter(n => fs.existsSync(path.join(pages, n, 'index.html'))).sort();
const named = /^\d+$/.test(which) ? null : which.split(','), names = named ?? all.filter((_, i) => i % Number(which) === 0);
fs.mkdirSync(out, { recursive: true });
const plain = t => String(t).replace(/\/~[\w-]{22}(?=\/)/g, '').replace(/blob:\S+/g, 'blob').replace(/https:\/\/studio\.example-tail\.ts\.net/g, '').replace(/:\d+(:\d+)?/g, '').split('\n')[0].slice(0, 220);
const wait = ms => new Promise(r => setTimeout(r, ms));

async function visit(ctx, s, name, side) {
  const said = new Set(), p = await ctx.newPage();
  p.setDefaultTimeout(15_000);
  p.on('pageerror', e => said.add(`error: ${plain(e.message)}`));
  p.on('console', m => { if (m.type() === 'error') said.add(`console: ${plain(m.text())}`); });
  p.on('requestfailed', r => { if (!/abort|cancel/i.test(r.failure()?.errorText ?? '')) said.add(`not loaded: ${plain(r.url())}`); });
  p.on('response', r => { if (r.status() >= 400) said.add(`${r.status()}: ${plain(r.url())}`); });
  p.on('dialog', d => d.dismiss().catch(() => {}));
  let seen = {};
  try {
    await p.goto(`${s.remote}/preview/${name}/`, { waitUntil: 'load' }).catch(e => said.add(`open: ${plain(e.message)}`));
    await wait(named ? 5000 : 1800);
    if (named) await p.screenshot({ path: path.join(out, `${name}-${side}${engine === 'webkit' ? '-webkit' : ''}.png`) });
    seen = await p.evaluate(() => ({
      words: document.body.innerText.length, text: document.body.innerText.slice(0, 600), elements: document.querySelectorAll('*').length, broken: [...document.images].filter(i => i.complete && !i.naturalWidth && i.src).length,
      fonts: [...document.fonts].filter(f => f.status === 'loaded').length, badFonts: [...document.fonts].filter(f => f.status === 'error').length, clips: [...document.querySelectorAll('video')].filter(v => v.error).length, url: location.pathname.split('/').length,
    }));
    for (let i = 0; i < 4; i++) { await p.locator('button:visible').nth(i).click({ timeout: 400, noWaitAfter: true }).catch(() => {}); await wait(120); }
    await wait(300);
  } catch (e) { said.add(`check: ${plain(e.message)}`); }
  await p.close().catch(() => {});
  return { said: [...said].sort(), seen };
}

// both trees answer from the same folder; each has its own servers and address
const sites = { before: await site(path.resolve(before), { pages, dist: path.resolve('board/dist') }), after: await site(path.resolve(after), { pages, dist: path.resolve('board/dist') }) };
const b = await (engine === 'webkit' ? webkit.launch() : chromium.launch({ executablePath, args: ['--ignore-certificate-errors', '--autoplay-policy=no-user-gesture-required'] }));
const got = {}, left = names.flatMap(n => ['before', 'after'].map(side => [n, side]));
async function hand() {
  for (let j; (j = left.shift());) {
    const [n, side] = j, ctx = await b.newContext({ viewport: { width: 1280, height: 800 }, ignoreHTTPSErrors: true, proxy: { server: sites[side].proxy } });
    (got[n] ??= {})[side] = await visit(ctx, sites[side], n, side); await ctx.close();
  }
}
await Promise.all(Array.from({ length: Number(process.env.T1041_HANDS || 8) }, hand));
await b.close(); for (const s of Object.values(sites)) s.stop();

const differ = {}, sums = {};
for (const [n, { before: x, after: y }] of Object.entries(got)) {
  const added = y.said.filter(l => !x.said.includes(l)), gone = x.said.filter(l => !y.said.includes(l));
  const off = Object.keys(y.seen).filter(k => (['words', 'elements'].includes(k) ? Math.abs(y.seen[k] - x.seen[k]) > 0.1 * Math.max(20, x.seen[k]) : !['url', 'text'].includes(k) && y.seen[k] !== x.seen[k])).map(k => `${k} ${x.seen[k]} -> ${y.seen[k]}`);
  if (added.length || off.length) differ[n] = { added, gone, off };
  for (const l of new Set(added.map(a => a.replace(/(not loaded|\d{3}): .*/, '$1')))) (sums[l] ??= []).push(n);
}
fs.writeFileSync(path.join(out, `${engine}.json`), JSON.stringify({ pages: names.length, differ, got }, null, 1));
console.log(`${engine}: ${names.length} pages, ${Object.keys(differ).length} say something new or look different`);
for (const [l, ns] of Object.entries(sums).sort((a, c) => c[1].length - a[1].length).slice(0, 40)) console.log(`  ${String(ns.length).padStart(3)}  ${l.slice(0, 200)}  (${ns.slice(0, 3).join(', ')})`);
for (const [n, d] of Object.entries(differ).filter(([, d]) => d.off.length).slice(0, 40)) console.log(`  looks different: ${n}: ${d.off.join('; ')}`);
