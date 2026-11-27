#!/usr/bin/env node
// T76's checks: the other projects' mark before the switcher's name (L-T76), on the sample preview (?others=idle|working|waiting), at
// 1440 and 402, dark and light. Per state: the mark's state and name, its colour (faint / muted / the link blue),
// its motion (none / the ring's rm-orbit / the 4 s burst); a tap on it opens the switcher's menu and a second closes
// it; Reduce Motion: nothing moves, the ring and the full sun show still. Captures of the bar at 2x
// (<state>-<layout>-<mode>.png, reduced-<state>-<layout>-<mode>.png); frames of the burst and the rotation, seeked
// through the Web Animations API (burst/NN.png, orbit/NN.png) and, with ffmpeg, burst.gif and orbit.gif.
// PASS/FAIL into <out>/results.txt; exits non-zero on a FAIL or a page error. Run by t76.sh on the PC.
//   node e2e/t76-check.mjs <out> [dist]
import { chromium } from 'playwright-core';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const here = path.dirname(new URL(import.meta.url).pathname);
const out = path.resolve(process.argv[2] ?? 't76-out'), dist = path.resolve(process.argv[3] ?? path.join(here, '..', 'dist-sample'));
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
const LABEL = { idle: 'Other projects: nothing happening', working: 'Other projects: sample-site is working', waiting: 'Other projects: sample-site has 1 waiting for you' };

/** The mark's facts, in the page. */
const read = p => p.evaluate(() => {
  const m = document.querySelector('header .others'); if (!m) return null;
  const svg = m.querySelector('svg'), cs = getComputedStyle(m), probe = document.createElement('span');
  // the token colours, resolved the way the mark's are
  const colour = v => { probe.style.color = `var(${v})`; m.appendChild(probe); const c = getComputedStyle(probe).color; probe.remove(); return c; };
  const ray = m.querySelector('.ray'), dot = m.querySelector('.dot');
  const sw = document.querySelector('header .switcher').getBoundingClientRect(), r = m.getBoundingClientRect(), g = svg.getBoundingClientRect(), chev = document.querySelector('header .switcher .chev').getBoundingClientRect();
  const bar = document.querySelector('header').firstElementChild;
  return {
    state: m.dataset.others, label: m.getAttribute('aria-label'), colour: cs.color,
    faint: colour('--color-text-faint'), muted: colour('--color-text-muted'), info: colour('--color-text-link'),
    svgAnim: getComputedStyle(svg).animationName, rayAnim: ray ? getComputedStyle(ray).animationName : null, dotAnim: dot ? getComputedStyle(dot).animationName : null,
    rayDur: ray ? getComputedStyle(ray).animationDuration : null, rayOpacity: ray ? +getComputedStyle(ray).opacity : null, rays: m.querySelectorAll('.ray').length,
    glyph: Math.round(parseFloat(getComputedStyle(svg).width)), chev: Math.round(chev.width), target: [Math.round(r.width), Math.round(r.height)],
    before: Math.round(document.querySelector('header .switcher-button .truncate').getBoundingClientRect().left - g.right), sameLine: Math.abs((g.top + g.bottom) / 2 - (chev.top + chev.bottom) / 2) <= 1.5, order: !!(m.compareDocumentPosition(document.querySelector('header .switcher')) & Node.DOCUMENT_POSITION_FOLLOWING), apart: Math.round(sw.left - 6 - r.right), right: r.right <= innerWidth,
    // the bar's overflow in px (the header's first row, as sample-check reads it), with the mark and with it hidden:
    // the mark must add none of its own
    overflow: bar.scrollWidth - bar.clientWidth, overflowWithout: (() => { m.style.display = 'none'; const o = bar.scrollWidth - bar.clientWidth; m.style.display = ''; return o; })(),
    bar: `${bar.tagName.toLowerCase()}.${[...bar.classList].slice(0, 3).join('.')}`, switcherWidth: Math.round(sw.width),
    clip: { x: Math.max(0, document.querySelector('header .logo').getBoundingClientRect().left - 12), y: Math.max(0, sw.top - 14), width: Math.min(innerWidth, Math.max(r.right, sw.right) + 24) - Math.max(0, document.querySelector('header .logo').getBoundingClientRect().left - 12), height: sw.height + 28 },
  };
});

const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  for (const mode of ['dark', 'light']) {
    for (const [layout, viewport, phone] of [['desktop', { width: 1440, height: 900 }, false], ['phone', { width: 402, height: 874 }, true]]) {
      for (const reduced of [false, true]) {
        const ctx = await b.newContext({ viewport, deviceScaleFactor: 2, ...(phone ? { isMobile: true, hasTouch: true } : {}), ...(reduced ? { reducedMotion: 'reduce' } : {}) });
        const p = await ctx.newPage(); p.on('pageerror', e => errors.push(`${layout} ${mode}: ${e.message}`));
        for (const state of ['idle', 'working', 'waiting']) {
          const tag = `${reduced ? 'reduced ' : ''}${layout} ${mode} ${state}`, check = (n, ok) => results.push(`${ok ? 'PASS' : 'FAIL'} ${tag}: ${n}`);
          await p.goto(base + `?mode=${mode}&others=${state}`, { waitUntil: 'networkidle' }); await pause(1200);
          const f = await read(p);
          if (!f) { check('the mark is there', false); continue; }
          check(`state ${f.state}, name "${f.label}"`, f.state === state && f.label === LABEL[state]);
          check(`the glyph is the chevron's size (${f.glyph} / ${f.chev} px), on its line, before the name (${f.before} px to its text; the targets ${f.apart} px apart); target ${f.target.join('×')}`, Math.abs(f.glyph - f.chev) <= 1 && f.sameLine && f.order && f.before >= 8 && f.before <= 14 && f.apart >= 0 && f.target[0] >= 24 && f.target[1] >= 24);
          check(`the mark adds no overflow to the bar (${f.bar}: ${f.overflow} px with it, ${f.overflowWithout} px without); the switcher ${f.switcherWidth} px; the mark inside the window`, f.overflow <= Math.max(1, f.overflowWithout) && f.right && f.switcherWidth > 40);
          const colour = { idle: f.faint, working: f.muted, waiting: f.info }[state];
          check(`colour ${f.colour} (want ${colour})`, f.colour === colour);
          if (reduced) {
            check(`still: nothing animates (${f.svgAnim} / ${f.rayAnim} / ${f.dotAnim})`, f.svgAnim === 'none' && (state !== 'waiting' || (f.rayAnim === 'none' && f.dotAnim === 'none')));
            if (state === 'waiting') check(`the full sun shows: ${f.rays} rays at opacity ${f.rayOpacity}`, f.rays === 8 && f.rayOpacity === 1);
          } else if (state === 'idle') check(`still (${f.svgAnim})`, f.svgAnim === 'none' && f.rays === 0);
          else if (state === 'working') check(`the ring turns (${f.svgAnim})`, f.svgAnim === 'rm-orbit');
          else check(`the burst loops: rays ${f.rayAnim} ${f.rayDur}, dot ${f.dotAnim}, ${f.rays} rays`, f.rayAnim === 'rm-burst-ray' && f.rayDur === '4s' && f.dotAnim === 'rm-burst-dot' && f.rays === 8);
          await p.screenshot({ path: `${out}/${reduced ? 'reduced-' : ''}${state}-${layout}-${mode}.png`, clip: f.clip });
          if (!reduced && state === 'waiting') {
            // a tap on the mark opens the switcher's menu; another closes it
            const m = p.locator('header .others'), list = p.getByRole('listbox', { name: 'Project' });
            if (phone) await m.tap(); else await m.click();
            await pause(900);
            const controls = await m.getAttribute('aria-controls'), listId = await list.getAttribute('id');
            check(`a tap on the mark opens the switcher; aria-controls ${controls} = the list's id`, await list.isVisible() && (await m.getAttribute('aria-expanded')) === 'true' && !!controls && controls === listId);
            if (phone) await m.tap(); else await m.click();
            await pause(900);
            const focus = () => p.evaluate(() => { const a = document.activeElement; return { mark: !!a?.classList.contains('others'), quiet: a?.dataset.quiet !== undefined, ring: a ? getComputedStyle(a).boxShadow : '' }; });
            const f1 = await focus();
            check(`a second tap closes it; focus back on the mark, no ring (${f1.ring})`, !(await list.isVisible()) && (await m.getAttribute('aria-expanded')) === 'false' && !(await m.getAttribute('aria-controls')) && f1.mark && f1.quiet && f1.ring === 'none');
            if (!phone) {
              // by keyboard: Enter on the mark opens it, Escape closes it with focus (and its ring) back on the mark
              await m.focus(); await p.keyboard.press('Enter'); await pause(900);
              const inList = await p.evaluate(() => !!document.activeElement?.closest('[role="listbox"]'));
              await p.keyboard.press('Escape'); await pause(900);
              const f2 = await focus();
              check(`by keyboard: Enter opens it (focus in the list ${inList}), Escape closes it, focus on the mark with its ring`, inList && !(await list.isVisible()) && f2.mark && !f2.quiet && f2.ring !== 'none');
              // the name still gives focus back to the name
              const name = p.locator('header .switcher-button');
              await name.click(); await pause(900); await name.click(); await pause(900);
              check('a tap on the name opens and closes as before, focus back on the name', await p.evaluate(() => !!document.activeElement?.classList.contains('switcher-button')) && !(await list.isVisible()));
            }
          }
        }
        await ctx.close();
      }
    }
  }

  // the 1024 bar (T66's fit): the PM icon's clearance from the left group, with the mark and with it hidden
  for (const width of [1024, 1100, 1180]) {
    const ctx = await b.newContext({ viewport: { width, height: 800 } }), p = await ctx.newPage();
    await p.goto(base + '?mode=dark', { waitUntil: 'networkidle' }); await pause(1200);
    const clear = () => p.evaluate(() => {
      const slot = document.querySelector('header [data-pm-centre]'); if (!slot) return null;
      const kids = [...slot.parentElement.children], at = kids.indexOf(slot), shown = slot.querySelector(':scope > [data-pm-vitals], :scope > .pm-icon')?.getBoundingClientRect();
      return { form: slot.dataset.pmCentre, left: Math.round(shown.left - Math.max(...kids.slice(0, at).map(k => k.getBoundingClientRect().right))) };
    });
    const withMark = await clear();
    await p.addStyleTag({ content: '.rmb .others { display: none !important; }' }); await pause(300);
    const without = await clear();
    results.push(`${withMark && withMark.left >= 16 ? 'PASS' : 'NOTE'} ${width}: the PM ${withMark?.form} clears the left group by ${withMark?.left} px with the mark, ${without?.left} px without`);
    await ctx.close();
  }

  // the recording: the mark at 8x, dark, its animations paused and seeked frame by frame
  for (const [state, name, frames] of [['waiting', 'burst', [...Array.from({ length: 17 }, (_, i) => i * 50), 1200, 2000, 3000, 3950, 4000, 4050, 4100, 4200, 4300, 4400, 4500, 4600, 4800]], ['working', 'orbit', Array.from({ length: 13 }, (_, i) => i * 500)]]) {
    for (const mode of ['dark', 'light']) {
      const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 8 });
      const p = await ctx.newPage(); p.on('pageerror', e => errors.push(`${name}: ${e.message}`));
      await p.goto(base + `?mode=${mode}&others=${state}`, { waitUntil: 'networkidle' }); await pause(1200);
      const dir = `${out}/${name}-${mode}`; fs.mkdirSync(dir, { recursive: true });
      const box = await p.locator('header .others').boundingBox();
      const clip = { x: box.x - 4, y: box.y - 4, width: box.width + 8, height: box.height + 8 };
      for (const [i, t] of frames.entries()) {
        await p.evaluate(t => { for (const a of document.querySelector('header .others').getAnimations({ subtree: true })) { a.pause(); a.currentTime = t; } }, t);
        await pause(30);
        await p.screenshot({ path: `${dir}/${String(i).padStart(2, '0')}-${t}ms.png`, clip });
      }
      await ctx.close();
      try {
        execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', name === 'burst' ? '12' : '6', '-pattern_type', 'glob', '-i', `${dir}/*.png`,
          '-vf', 'split[a][b];[a]palettegen[p];[b][p]paletteuse', `${out}/${name}-${mode}.gif`]);
      } catch { results.push(`NOTE no ${name}-${mode}.gif (ffmpeg missing or failed); the frames are in ${dir}`); }
    }
  }
} finally { await b.close(); server.close(); }
if (errors.length) results.push('FAIL page errors: ' + [...new Set(errors)].join(' | '));
fs.writeFileSync(`${out}/results.txt`, results.join('\n') + '\n');
console.log(results.join('\n'));
process.exit(results.some(r => r.startsWith('FAIL')) ? 1 : 0);
