#!/usr/bin/env node
// T57 (D340) and T56 on the sample project (its fixture has five started cards, B3–B6 and B8, eng1 carrying two).
// On the PC, through t57.sh: node e2e/t57-check.mjs <out> <after dist> <main dist>
//   - Queued's started cards fold into one row, "Being worked on · 5", folded by default, the not-started cards right
//     under it; it opens and folds again by mouse, keyboard (Enter, Space) and tap; open or folded survives a reload
//   - desktop, folded: the five connectors start from the row's right edge; hovering or focusing the row lights them,
//     the row and the members' cards. Open: from each card, as T33 drew them. The phone: the same row, no lines
//   - a not-started card drags (reorders) with the row folded, by mouse (the phone has no drag since T118)
//   - reduced motion: no height ease, the chevron doesn't turn
//   - T56: the started cards' and the row's separation from the column, measured in both themes (contrast.txt)
//   - captures: Queued folded and open at 1440 and 402, dark and light, beside main's Queued
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const out = path.resolve(process.argv[2] ?? 't57-out');
const after = path.resolve(process.argv[3] ?? 'dist-sample'), main = process.argv[4] && path.resolve(process.argv[4]);
fs.mkdirSync(out, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png' };
const serve = async dist => {
  const server = http.createServer((req, res) => {
    const f = path.join(dist, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/$/, '/index.html'));
    if (!f.startsWith(dist) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
  }).listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  return { server, base: `http://127.0.0.1:${server.address().port}/` };
};
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const results = [], errors = [], contrast = [], pause = ms => new Promise(r => setTimeout(r, ms));
const b = await chromium.launch({ executablePath: exe, headless: true });
const A = await serve(after), M = main ? await serve(main) : null;
const STARTED = ['B3', 'B4', 'B5', 'B6', 'B8'];

const row = p => p.locator('button.fold-row');
const expanded = async p => (await row(p).getAttribute('aria-expanded')) === 'true';
// the started cards in view (folded, the content is 0 high and inert)
const shown = p => p.evaluate(() => [...document.querySelectorAll('.card[data-started]')].filter(c => { const r = c.getBoundingClientRect(), clip = c.closest('[role="region"]')?.getBoundingClientRect(); return r.height > 0 && clip && clip.height > 20 && !c.closest('[inert]'); }).map(c => c.dataset.started));
// the connectors: where each starts, against the row and the started cards
const ends = p => p.evaluate(() => {
  const svg = document.querySelector('svg.connectors');
  if (!svg) return { n: 0, lines: [] };
  const box = svg.getBoundingClientRect(), row = document.querySelector('button.fold-row').getBoundingClientRect();
  const lines = [...svg.querySelectorAll('[data-connector]')].map(g => {
    const [a] = [...g.querySelectorAll('circle')].map(c => [box.left + +c.getAttribute('cx'), box.top + +c.getAttribute('cy')]);
    const code = g.dataset.connector.split('>')[0], card = [...document.querySelectorAll(`.card[data-started="${code}"]`)][0]?.getBoundingClientRect();
    return { key: g.dataset.connector, onRow: Math.abs(a[0] - row.right) <= 2 && Math.abs(a[1] - (row.top + row.height / 2)) <= 2,
      onCard: !!card && card.height > 0 && Math.abs(a[0] - card.right) <= 2 && a[1] >= card.top && a[1] <= card.bottom };
  });
  return { n: lines.length, lines };
});
const lit = p => p.evaluate(() => ({
  els: [...document.querySelectorAll('.card[data-lit], .fold-row[data-lit]')].map(c => c.classList.contains('fold-row') ? 'row' : c.dataset.started ?? c.dataset.connectTo).sort(),
  lines: [...document.querySelectorAll('svg.connectors [data-connector][data-lit]')].map(g => g.dataset.connector).sort(),
}));
// T56: what separates a started card, and the row, from the column: fill against the column, and the hairline's colour
const separation = p => p.evaluate(() => {
  const rgb = c => (c.match(/[\d.]+/g) ?? []).map(Number);
  const lum = c => { const [r, g, b] = rgb(c).slice(0, 3).map(v => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return +((x + 0.05) / (y + 0.05)).toFixed(2); };
  // what the cards lie on: the column on desktop; on the phone (no column container) the first opaque ground behind it
  const ground = el => { for (let e = el; e; e = e.parentElement) { const c = getComputedStyle(e).backgroundColor, v = rgb(c); if (v.length === 3 || v[3] === 1) return c; } return 'rgb(255, 255, 255)'; };
  const col = ground(document.querySelector('section[aria-label="Queued"]'));
  const opaque = c => (rgb(c).length === 3 || rgb(c)[3] === 1) ? c : col; // a transparent fill shows the column
  const edge = el => (getComputedStyle(el).boxShadow.match(/rgba?\([^)]*\)/) ?? ['none'])[0];
  const of = el => { const fill = opaque(getComputedStyle(el).backgroundColor), e = edge(el); return { fill, fillRatio: ratio(fill, col), edge: e, edgeRatio: e === 'none' ? 0 : ratio(e, col) }; };
  const s = document.querySelector('.card[data-started]'), other = document.querySelector('section[aria-label="Queued"] [role="listitem"] .card');
  return { column: col, started: of(s), row: of(document.querySelector('button.fold-row')), card: other && of(other) };
});
const queuedClip = p => p.evaluate(() => { const r = document.querySelector('section[aria-label="Queued"]').getBoundingClientRect(); return { x: Math.max(0, r.left + scrollX - 8), y: Math.max(0, r.top + scrollY - 8), width: r.width + 16, height: Math.min(r.height + 16, 1400) }; });

try {
  for (const mode of ['dark', 'light']) {
    for (const [label, viewport, phone] of [['desktop', { width: 1440, height: 900 }, false], ['phone', { width: 402, height: 874 }, true]]) {
      const check = (n, ok) => results.push(`${ok ? 'PASS' : 'FAIL'} ${label} ${mode}: ${n}`);
      const ctx = await b.newContext({ viewport, ...(phone ? { deviceScaleFactor: 3, isMobile: true, hasTouch: true } : {}) });
      const p = await ctx.newPage(); p.on('pageerror', e => errors.push(e.message));
      const load = async () => { await p.goto(A.base + `?mode=${mode}`, { waitUntil: 'networkidle' }); await pause(1400); if (phone) { await p.getByRole('button', { name: /^Queued/ }).tap(); await pause(900); } };
      await load();
      const queued = p.getByRole('region', { name: 'Queued', exact: true });
      const click = async () => { if (phone) await row(p).tap(); else await row(p).click(); await pause(700); };

      // folded by default, with the count; the not-started cards right under the row
      const words = (await row(p).innerText()).replace(/\s+/g, ' ').trim();
      check(`one row, folded by default, with the count (${JSON.stringify(words)}, ${await row(p).getAttribute('aria-label')})`, (await row(p).count()) === 1 && !(await expanded(p)) && /^Being worked on · 5$/.test(words));
      check(`…no started card shows (${(await shown(p)).join(' ')})`, (await shown(p)).length === 0);
      const under = await queued.evaluate(q => { const r = q.querySelector('button.fold-row').getBoundingClientRect(), f = q.querySelector('[role="list"][aria-label="Queued"] [role="listitem"]').getBoundingClientRect(); return { gap: f.top - r.bottom, rowH: r.height }; });
      // 24 = the column's 16 between groups plus the sortable list's own 8 px inset, as under main's last started card
      check(`…the first not-started card right under it (${under.gap.toFixed(1)} px; the row ${under.rowH.toFixed(0)} px tall)`, under.gap >= 12 && under.gap <= 24 && under.rowH >= 40 && under.rowH <= 56);
      // the row's right edge on the cards' (a touch desktop's cards stop at the grip gutter; the phone has none, T118), within 1 px
      const edge = await queued.evaluate(q => { const r = q.querySelector('button.fold-row').getBoundingClientRect(), c = q.querySelector('[role="list"][aria-label="Queued"] [role="listitem"] .card').getBoundingClientRect(); return { row: r.right, card: c.right, left: r.left - c.left }; });
      check(`…its right edge on the cards' right edge (${edge.row.toFixed(1)} against ${edge.card.toFixed(1)}; left ${edge.left.toFixed(1)} px off)`, Math.abs(edge.row - edge.card) <= 1 && Math.abs(edge.left) <= 1);
      const fill = await p.evaluate(() => { const r = getComputedStyle(document.querySelector('button.fold-row')), c = getComputedStyle(document.querySelector('[role="listitem"] .card')); return { r: r.backgroundColor, c: c.backgroundColor }; });
      check(`…the cards' own surface (${fill.r} against a card's ${fill.c})`, fill.r === fill.c);
      await p.screenshot({ path: `${out}/${label}-${mode}-folded.png`, ...(phone ? {} : { fullPage: true, clip: await queuedClip(p) }) });

      if (!phone) {
        // folded: the lines start from the row; hovering it lights them all, the row and the members
        const e = await ends(p);
        check(`folded: five connectors, each from the row's right edge (${e.lines.filter(l => l.onRow).length}/${e.n})`, e.n === 5 && e.lines.every(l => l.onRow));
        await p.setViewportSize({ width: 1440, height: 1600 }); await pause(500);
        await row(p).hover(); await pause(400);
        const h = await lit(p);
        check(`hovering the row lights the row, its five lines and the members' cards (${h.els.join(' ')} | ${h.lines.length})`, h.els.join() === 'eng1,eng2,eng3,eng7,row' && h.lines.length === 5);
        await pause(600); await p.screenshot({ path: `${out}/${label}-${mode}-folded-hover.png` });
        await p.mouse.move(2, 2); await pause(300);
        check('…moving off clears it', (await lit(p)).els.length === 0);
        await p.locator('[data-connect-to="eng3"]').hover(); await pause(400);
        const m = await lit(p);
        check(`hovering eng3's card lights its line and the row (${m.els.join(' ')} | ${m.lines.join(' ')})`, m.els.join() === 'eng3,row' && m.lines.join() === 'B6>eng3');
        await p.mouse.move(2, 2); await pause(300);
        await p.setViewportSize(viewport); await pause(400);
      } else check('the phone draws no connectors', (await p.locator('svg.connectors [data-connector]').count()) === 0);

      // a not-started card drags with the row folded: T8 above T7 (desktop: nothing drags on the phone, T118)
      if (!phone) { const list = queued.getByRole('list', { name: 'Queued' }), ids = () => list.locator('[role="listitem"] [data-id]').evaluateAll(es => es.map(e => e.getAttribute('data-id')));
        const before = await ids(), t7 = await list.locator('[role="listitem"]', { hasText: 'T7' }).first().boundingBox(), t8 = await list.locator('[role="listitem"]', { hasText: 'T8' }).first().boundingBox();
        const from = { x: t8.x + t8.width / 2, y: t8.y + 30 }, to = { x: t7.x + t7.width / 2, y: t7.y + 8 };
        await p.mouse.move(from.x, from.y); await p.mouse.down();
        for (let i = 1; i <= 16; i++) { await p.mouse.move(from.x + (to.x - from.x) * i / 16, from.y + (to.y - from.y) * i / 16); await pause(16); }
        await pause(150); await p.mouse.up();
        await pause(1200);
        const now = await ids();
        check(`with the row folded, T8 drags above T7, no scrolling (${before.join(' ')} → ${now.join(' ')}; T7 at ${Math.round(t7.y)} of ${viewport.height})`, now.indexOf('T8') < now.indexOf('T7') && before.indexOf('T8') > before.indexOf('T7') && t7.y + t7.height / 2 < viewport.height);
        check('…the row stays folded', !(await expanded(p)));
      }

      // open and fold by mouse or tap
      await click();
      check(`a ${phone ? 'tap' : 'click'} opens it to the five started cards (${(await shown(p)).join(' ')})`, (await expanded(p)) && (await shown(p)).join() === STARTED.join());
      if (!phone) {
        const e = await ends(p);
        check(`open: the connectors start from each card again (${e.lines.filter(l => l.onCard).length}/${e.n})`, e.n === 5 && e.lines.every(l => l.onCard));
      }
      await p.screenshot({ path: `${out}/${label}-${mode}-open.png`, ...(phone ? { fullPage: true } : { fullPage: true, clip: await queuedClip(p) }) });
      // T56: the separation, measured with the cards open
      const sep = await separation(p);
      contrast.push(`${label} ${mode}: column ${sep.column}; started card fill ${sep.started.fill} (${sep.started.fillRatio}:1), hairline ${sep.started.edge} (${sep.started.edgeRatio}:1); row fill ${sep.row.fill} (${sep.row.fillRatio}:1), hairline ${sep.row.edge} (${sep.row.edgeRatio}:1); a not-started card fill ${sep.card?.fill} (${sep.card?.fillRatio}:1)`);
      if (mode === 'light') check(`T56 light: a started card takes the cards' fill on the column (${sep.started.fill} = ${sep.card?.fill}, ${sep.started.fillRatio}:1 against ${sep.column})`, sep.started.fill === sep.card?.fill && sep.started.fill !== sep.column);
      // the reload keeps it open
      await load();
      check('open survives a reload', await expanded(p));
      await click();
      check(`a second ${phone ? 'tap' : 'click'} folds it`, !(await expanded(p)) && (await shown(p)).length === 0);
      await load();
      check('…and folded survives a reload', !(await expanded(p)));

      // keyboard: Enter opens, Space folds
      if (!phone) {
        await row(p).focus(); await pause(200);
        const ring = await row(p).evaluate(e => getComputedStyle(e).boxShadow);
        check(`the row takes keyboard focus, with a ring (${ring.slice(0, 40)})`, await row(p).evaluate(e => document.activeElement === e) && ring !== 'none');
        const k = await lit(p);
        check(`…and focusing it lights its lines (${k.lines.length})`, k.lines.length === 5 && k.els.includes('row'));
        await p.keyboard.press('Enter'); await pause(700);
        check('Enter opens it', await expanded(p));
        await p.keyboard.press(' '); await pause(700);
        check('Space folds it', !(await expanded(p)));
      }

      // main's Queued beside this
      if (M) {
        const mp = await ctx.newPage();
        await mp.goto(M.base + `?mode=${mode}`, { waitUntil: 'networkidle' }); await pause(1400);
        if (phone) { await mp.getByRole('button', { name: /^Queued/ }).tap(); await pause(900); }
        const mg = await mp.evaluate(() => { const s = [...document.querySelectorAll('section[aria-label="Queued"] .card[data-started]')].pop()?.getBoundingClientRect(), f = document.querySelector('section[aria-label="Queued"] [role="list"][aria-label="Queued"] [role="listitem"]')?.getBoundingClientRect(); return s && f ? f.top - s.bottom : null; });
        contrast.push(`${label} ${mode} main: the first not-started card sits ${mg} px under the last started card`);
        await mp.screenshot({ path: `${out}/${label}-${mode}-main.png`, ...(phone ? {} : { fullPage: true, clip: await queuedClip(mp) }) });
        await mp.close();
      }
      await ctx.close();
    }
  }
  // reduced motion: no height ease, no turning chevron
  { const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
    const p = await ctx.newPage(); p.on('pageerror', e => errors.push(e.message));
    await p.goto(A.base + '?mode=dark', { waitUntil: 'networkidle' }); await pause(600);
    await row(p).click(); await pause(60);
    const m = await p.evaluate(() => { const r = document.querySelector('button.fold-row'), c = document.getElementById(r.getAttribute('aria-controls')); const g = getComputedStyle(c); return { grid: g.transitionProperty === 'none' ? 'none' : g.transitionDuration, chev: getComputedStyle(r.querySelector('svg')).transitionDuration, h: c.getBoundingClientRect().height }; });
    results.push(`${/^(none|0s)/.test(m.grid) && /^0s/.test(m.chev) && m.h > 100 ? 'PASS' : 'FAIL'} desktop reduced motion: opens at once, no height ease, no turning chevron (${m.grid}; ${m.chev}; ${Math.round(m.h)} px after 60 ms)`);
    await ctx.close(); }
} finally { await b.close(); A.server.close(); M?.server.close(); }
if (errors.length) results.push('FAIL page errors: ' + [...new Set(errors)].join(' | '));
fs.writeFileSync(`${out}/contrast.txt`, contrast.join('\n') + '\n');
console.log(results.join('\n'));
console.log('\n' + contrast.join('\n'));
process.exit(results.some(r => r.startsWith('FAIL')) ? 1 : 0);
