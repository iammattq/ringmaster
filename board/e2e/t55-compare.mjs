#!/usr/bin/env node
// T55: the PM's context ring and bar before (the hand-drawn stand-ins, T47) and after (levain's ProgressRing and
// ProgressBar, xs), side by side at 250k (amber), 320k (red) and 350k (full), at 1440 and 402, dark and light. Each
// build's sample preview gets the same reading through its pulse hook (rm-sample-pm), with the context warning
// (?context) first in Your work so the bar shows too. On the PC only (a headless browser):
//   node e2e/t55-compare.mjs <before dist-sample> <after dist-sample> <out>
// Writes <out>/t55-<width>-<tokens>-<mode>.png: the header (and, on the phone, the popover with the ring), the
// warning's card, its dialog; before on the left, after on the right. Then measures both and checks they agree: the
// ring's size, its arc's colour and fill; the bar's fill colour and width, its track's height, the number's colour and
// size; each colour against the board's own for the reading (--rm-amber, --rm-red, muted text) in that build, so a
// token that moved with the levain pin shows as a NOTE. PASS or FAIL each; exits 1 on any FAIL.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const [beforeDist, afterDist, outArg] = process.argv.slice(2);
if (!outArg) { console.error('usage: t55-compare.mjs <before dist> <after dist> <out>'); process.exit(2); }
const out = path.resolve(outArg);
fs.mkdirSync(out, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png' };
// each on a free port from the OS (D282)
const serve = (dist) => new Promise(ok => {
  const s = http.createServer((req, res) => {
    const root = path.resolve(dist), f = path.join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/$/, '/index.html'));
    if (!f.startsWith(root) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
  });
  s.listen(0, '127.0.0.1', () => ok(s));
});
const servers = [await serve(beforeDist), await serve(afterDist)];
const ports = servers.map(s => s.address().port);
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const b = await chromium.launch({ executablePath: exe, headless: true });
const pause = ms => new Promise(r => setTimeout(r, ms));
let fails = 0;
const check = (name, ok, detail) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : ' ' + JSON.stringify(detail)}`); if (!ok) fails++; };

// both builds' markup: the stand-ins' (svg.ctx-ring, .track/.fill/.num) or levain's (data-part)
const measure = () => {
  const ring = document.querySelector('svg.ctx-ring, [data-pm-tokens] svg');
  const arc = ring && [...ring.querySelectorAll('circle')].at(-1);
  const bar = document.querySelector('[data-stack-card="alarm-W-pm-context"] [data-ctx-bar]');
  const q = (sel) => bar?.querySelector(sel);
  const track = q('.track, [data-part="track"]'), fill = q('.fill, [data-part="fill"]'), num = q('.num, [data-part="value"]');
  const cs = (e) => e && getComputedStyle(e);
  // the colour the board means for this reading, resolved in this build's page: its amber, its red, else muted text
  const tone = document.querySelector('[data-pm-tokens]')?.dataset.pmTokens ?? 'ok';
  const probe = document.createElement('i'); probe.style.color = { amber: 'var(--rm-amber)', red: 'var(--rm-red)', ok: 'var(--color-text-muted)' }[tone];
  (ring ?? document.body).parentElement.append(probe); const expect = cs(probe).color; probe.remove();
  return { tone, expect,
    ring: ring && { h: Math.round(ring.getBoundingClientRect().height * 10) / 10, arc: cs(arc).stroke, track: cs(ring.querySelector('circle')).stroke,
      width: cs(arc).strokeWidth, fill: Math.round(parseFloat(arc.getAttribute('stroke-dasharray') ?? '0')) },
    bar: bar && { fill: cs(fill).backgroundColor, track: cs(track).backgroundColor, trackH: track.getBoundingClientRect().height,
      pct: Math.round(fill.getBoundingClientRect().width / track.getBoundingClientRect().width * 100), num: cs(num).color, numSize: cs(num).fontSize, text: num.textContent,
      // T55 review: levain's value text is type-caption, with its own leading and weight; the card mustn't grow
      numLH: cs(num).lineHeight, numWeight: cs(num).fontWeight, rowH: bar.getBoundingClientRect().height,
      cardH: bar.closest('[data-stack-card]').getBoundingClientRect().height },
  };
};
/** The warning's dialog, open: the context row's height, the number's leading and weight, the dialog's height. */
const measureDialog = () => {
  const dlg = document.querySelector('[role="dialog"]'), row = dlg?.querySelector('[data-alarm-context]');
  const num = row?.querySelector('.num, [data-part="value"]');
  return row && { rowH: row.getBoundingClientRect().height, dialogH: dlg.getBoundingClientRect().height, numLH: getComputedStyle(num).lineHeight, numWeight: getComputedStyle(num).fontWeight };
};
/** The card's node in Chromium's accessibility tree (role and name), and its subtree as Playwright's aria snapshot. */
const accessible = async (p, card) => {
  const cdp = await p.context().newCDPSession(p);
  try {
    const { root } = await cdp.send('DOM.getDocument', { depth: 0 });
    const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: '[data-stack-card="alarm-W-pm-context"]' });
    const { nodes } = await cdp.send('Accessibility.getPartialAXTree', { nodeId, fetchRelatives: false });
    const n = nodes[0];
    return { role: n.role?.value, name: n.name?.value ?? '', ignored: !!n.ignored, snapshot: await card.ariaSnapshot() };
  } finally { await cdp.detach(); }
};

try {
  for (const [w, h, phone] of [[1440, 900, false], [402, 874, true]]) {
    const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, ...(phone ? { isMobile: true, hasTouch: true } : {}) });
    for (const mode of ['dark', 'light']) {
      for (const tokens of [250_000, 320_000, 350_000]) {
        const shots = [], reads = [];
        for (const port of ports) {
          const p = await ctx.newPage();
          await p.goto(`http://127.0.0.1:${port}/?mode=${mode}&context&pm=working`, { waitUntil: 'networkidle' }); await pause(900);
          await p.evaluate(n => window.dispatchEvent(new CustomEvent('rm-sample-pm', { detail: { state: 'working', since: Date.now() - 252_000, tokens: n, cost: 3.2 } })), tokens);
          await pause(900);
          const s = { header: (await p.screenshot({ clip: { x: 0, y: 0, width: w, height: 48 } })).toString('base64') };
          const icon = p.locator('header [data-pm-icon]').first();
          if (await icon.count()) {
            await (phone ? icon.tap() : icon.click()); await pause(900);
            s.pop = (await p.screenshot({ clip: { x: 0, y: 0, width: w, height: 110 } })).toString('base64');
          }
          reads.push(await p.evaluate(measure));
          if (s.pop) { await p.keyboard.press('Escape'); await pause(600); }
          const card = p.locator('[data-stack-card="alarm-W-pm-context"]').first();
          if (await card.count()) {
            s.card = (await card.screenshot()).toString('base64');
            reads.at(-1).ax = await accessible(p, card);
            const t = await card.locator('[data-card-title]').boundingBox();
            await (phone ? p.touchscreen.tap(t.x + t.width / 2, t.y + t.height / 2) : p.mouse.click(t.x + t.width / 2, t.y + t.height / 2)); await pause(1200);
            const dlg = p.getByRole('dialog').first();
            if (await dlg.count()) { s.dialog = (await dlg.screenshot()).toString('base64'); reads.at(-1).dialog = await p.evaluate(measureDialog); }
          }
          shots.push(s); await p.close();
        }
        const img = (b64) => (b64 ? `<img style="display:block;max-width:100%" src="data:image/png;base64,${b64}">` : '<p>(none)</p>');
        const col = (label, s) => `<div style="flex:1 1 ${phone ? 380 : 700}px;min-width:0"><div>${label}</div>${img(s.header)}${s.pop ? '<div>the popover open</div>' + img(s.pop) : ''}<div style="height:8px"></div>${img(s.card)}<div style="height:8px"></div>${img(s.dialog)}</div>`;
        const sheet = await ctx.newPage();
        await sheet.setViewportSize({ width: phone ? 2 * w + 24 : 1460, height: 200 });
        await sheet.setContent(`<body style="margin:0;font:12px system-ui;background:#888;color:#111;padding:8px">
          <div style="margin-bottom:6px">PM context ${Math.round(tokens / 1000)}k, ${w} px, ${mode}</div>
          <div style="display:flex;flex-wrap:${phone ? 'nowrap' : 'wrap'};gap:8px">${col('before: the stand-ins (T47)', shots[0])}${col('after: levain ProgressRing / ProgressBar, xs (T55)', shots[1])}</div></body>`);
        await sheet.screenshot({ path: `${out}/t55-${w}-${Math.round(tokens / 1000)}k-${mode}.png`, fullPage: true });
        await sheet.close();

        const [x, y] = reads, at = `${w} ${mode} ${Math.round(tokens / 1000)}k`;
        check(`${at}: both draw the ring and the bar`, !!(x.ring && y.ring && x.bar && y.bar), reads);
        if (!(x.ring && y.ring && x.bar && y.bar)) continue;
        check(`${at}: the ring's size (${x.ring.h} / ${y.ring.h} px) and stroke (${x.ring.width} / ${y.ring.width})`, Math.abs(x.ring.h - y.ring.h) < 0.5 && x.ring.width === y.ring.width, [x.ring, y.ring]);
        // same colour at the same number: each build draws the board's colour for the reading (its own tokens), and
        // before and after agree wherever those tokens do (a token that moved with the levain pin is a NOTE, not the swap)
        const same = (a, b) => a === b || x.expect !== y.expect;
        check(`${at}: the tone (${x.tone} / ${y.tone})`, x.tone === y.tone, [x.tone, y.tone]);
        if (x.expect !== y.expect) console.log(`NOTE ${at}: the board's ${x.tone} colour itself moved with the levain tokens: ${x.expect} before, ${y.expect} after`);
        check(`${at}: the ring's arc in the board's ${y.tone} colour (${x.ring.arc} / ${y.ring.arc}; the token ${x.expect} / ${y.expect}), track (${x.ring.track} / ${y.ring.track}) and fill (${x.ring.fill}% / ${y.ring.fill}%)`,
          x.ring.arc === x.expect && y.ring.arc === y.expect && same(x.ring.arc, y.ring.arc) && x.ring.track === y.ring.track && x.ring.fill === y.ring.fill, [x.ring, y.ring]);
        check(`${at}: the bar's fill in the board's ${y.tone} colour (${x.bar.fill} / ${y.bar.fill}), track (${x.bar.track} / ${y.bar.track}), ${x.bar.trackH} / ${y.bar.trackH} px high, ${x.bar.pct}% / ${y.bar.pct}% full`,
          x.bar.fill === x.expect && y.bar.fill === y.expect && same(x.bar.fill, y.bar.fill) && x.bar.track === y.bar.track && x.bar.trackH === y.bar.trackH && Math.abs(x.bar.pct - y.bar.pct) <= 1, [x.bar, y.bar]);
        check(`${at}: the number "${x.bar.text}" / "${y.bar.text}", its colour (${x.bar.num} / ${y.bar.num}) and size (${x.bar.numSize} / ${y.bar.numSize})`,
          x.bar.text === y.bar.text && x.bar.num === x.expect && y.bar.num === y.expect && same(x.bar.num, y.bar.num) && x.bar.numSize === y.bar.numSize, [x.bar, y.bar]);
        // T55 review: type-caption brings its own leading and weight; nothing may grow, on the card or in the dialog
        check(`${at}: the number's leading (${x.bar.numLH} / ${y.bar.numLH}) and weight (${x.bar.numWeight} / ${y.bar.numWeight}); the card's row ${x.bar.rowH} / ${y.bar.rowH} px, the card ${x.bar.cardH} / ${y.bar.cardH} px`,
          x.bar.numLH === y.bar.numLH && x.bar.numWeight === y.bar.numWeight && x.bar.rowH === y.bar.rowH && x.bar.cardH === y.bar.cardH, [x.bar, y.bar]);
        const [dx, dy] = [x.dialog, y.dialog];
        check(`${at}: the dialog's context row ${dx?.rowH} / ${dy?.rowH} px, the dialog ${dx?.dialogH} / ${dy?.dialogH} px, the number's leading (${dx?.numLH} / ${dy?.numLH}) and weight (${dx?.numWeight} / ${dy?.numWeight})`,
          !!dx && !!dy && dx.rowH === dy.rowH && dx.dialogH === dy.dialogH && dx.numLH === dy.numLH && dx.numWeight === dy.numWeight, [dx, dy]);
        // T55 review: levain hides the visible number from assistive tech; the card must still say it
        for (const [label, r] of [['before', x], ['after', y]]) console.log(`INFO ${at} ${label}: card ${r.ax?.role} "${r.ax?.name}"${r.ax?.ignored ? ' (ignored)' : ''}; snapshot: ${JSON.stringify(r.ax?.snapshot)}`);
        const says = (r) => !!r.ax && (r.ax.name.includes(y.bar.text) || r.ax.snapshot.includes(y.bar.text));
        check(`${at}: the card's accessible name or content says "${y.bar.text}" (before ${says(x)}, after ${says(y)})`, says(y) || !says(x), [x.ax, y.ax]);
        check(`${at}: the card's accessible name is the same (${JSON.stringify(x.ax?.name)} / ${JSON.stringify(y.ax?.name)})`, x.ax?.name === y.ax?.name, [x.ax, y.ax]);
      }
    }
    await ctx.close();
  }
} finally { await b.close(); for (const s of servers) s.close(); }
console.log(`t55-compare: ${fails ? fails + ' FAIL' : 'all PASS'}, sheets in ${out}`);
process.exit(fails ? 1 : 0);
