// T829: the board's text is one step down the type scale. The branch's build beside main's on the same boards, screen by
// screen, every element of one against the same element of the other: its text a step smaller, its spacing and icons the
// same, and nothing cut off or running over that wasn't.
// Run from board/ on the PC: node e2e/t829.mjs <main's dist>   (t829-pc.sh builds both). Pairs: <frame>-<width>-{before,after}.png
// `--check` takes no pictures. The Flow map (.rm-flow) is left out: t829-flow.mjs has it.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { show } from './flow-lib.mjs';

const out = process.env.HEAVY_OUT, NOW = '2026-01-15T15:30:00.000Z';
const load = f => JSON.parse(fs.readFileSync('e2e/fixture/' + f));
const file = out + '/t829-state.json';
fs.writeFileSync(file, JSON.stringify({ ...load('state.json'), cardChats: load('card-chats.json').briefs, metrics: load('metrics-t461.json') }));
const serve = async dist => {
  const server = spawn(process.execPath, ['e2e/fixture-server.mjs'], { env: { ...process.env, FIXTURE_DIST: dist, FIXTURE_STATE: file, FIXTURE_NOW: NOW, FIXTURE_PULSE_MS: '0' } });
  server.stderr.pipe(process.stderr);
  return { server, url: String((await once(server.stdout, 'data'))[0]).match(/http:\S+?(?=\/?\s|$)/)[0] };
};
const sides = { before: await serve(process.argv[2]), after: await serve('dist') };
const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(x => x && fs.existsSync(x));
const pictures = !process.argv.includes('--check');
const browser = await chromium.launch({ executablePath });

const press = (p, l) => (p.phone ? l.tap() : l.click());
const card = async (p, id) => {
  const c = p.locator(`[data-id="${id}"][data-open-on-tap], [data-id="${id}"][role="button"]`).first();
  if (p.phone) for (const pill of ['Queued', 'In progress']) {
    const box = await c.boundingBox();
    if (box && box.x >= 0 && box.x < 390) break;
    await p.getByRole('button', { name: new RegExp('^' + pill) }).first().tap();
    await p.waitForTimeout(900);
  }
  await c.evaluate(e => e.scrollIntoView({ block: 'center' }));
  await (p.phone ? c.tap({ position: { x: 24, y: 16 } }) : c.click({ position: { x: 24, y: 16 } }));
  await p.getByRole('dialog').last().waitFor();
};
// [frame, address, steps, a picture?]
const SCREENS = [
  ['project', '&tab=project', async () => {}, true],
  ['foryou', '&tab=project', p => press(p, p.locator('.fy-bar')), true],
  ['card', '&tab=project', p => card(p, 'T6'), true],
  ['thread', '&tab=project', async p => {
    await card(p, 'B3');
    const chat = p.getByRole('dialog').last().locator('[data-card-chat-open]');
    if (p.phone && await chat.count()) { await chat.tap(); await p.waitForTimeout(900); }
    await p.getByRole('dialog').last().locator('[data-dialog-scroll]').first().evaluate(e => { e.scrollTop = e.scrollHeight; });
  }, true],
  ['metrics', '&tab=metrics', p => p.locator('[data-metrics]').waitFor(), true],
  ['month', '&tab=metrics', p => press(p, p.locator('#metrics-view').getByText('Month')), false],
  ['idea', '&fixture=ideas&tab=idea', async () => {}, false],
  ['switcher', '&tab=project', p => (p.phone ? null : p.locator('.switcher-button').click()), false],
];

// every element but the Flow map's and the insides of drawings: where it is in the page, its text's size, its spacing,
// a drawing's size, and what of its words is cut off
const read = () => {
  const list = [], num = v => Math.round(parseFloat(v) * 100) / 100 || 0;
  const own = e => [...e.childNodes].filter(n => n.nodeType === 3).map(n => n.data.trim()).join(' ').trim();
  const walk = (e, at) => {
    if (e.matches('.rm-flow, script, style, noscript')) return;
    const c = getComputedStyle(e), r = e.getBoundingClientRect(), svg = e.tagName === 'svg', box = e.matches('input, textarea, select');
    const pseudo = ['::before', '::after'].map(q => getComputedStyle(e, q)).filter(s => /^"[^"]*\S/.test(s.content)).map(s => num(s.fontSize));
    const text = own(e);
    list.push({ at, name: e.tagName.toLowerCase() + (e.getAttribute('class') ? '.' + e.getAttribute('class').trim().split(/\s+/).slice(0, 4).join('.') : ''), text: text.slice(0, 50), box,
      size: text || box ? num(c.fontSize) : null, pseudo, svg: svg ? [num(c.width), num(c.height)] : null, shown: r.width > 0 && r.height > 0,
      space: ['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'marginTop', 'marginBottom', 'rowGap', 'columnGap'].map(k => num(c[k])).join(' '),
      // sideways: past its box. Downwards: only where the box hides it (a one-line box of line height 1 is always a little under its letters)
      cut: !!text && !svg && c.display !== 'inline' && [e.scrollWidth - e.clientWidth > 1, e.scrollHeight - e.clientHeight > 1 && /hidden|clip/.test(c.overflowY)] });
    // T848: the map, there once Build and Deploy opens on it, doesn't count in its neighbours' places
    if (!svg) [...e.children].filter(k => !k.matches('.rm-flow')).forEach((k, i) => walk(k, at + '/' + i));
    else [...e.querySelectorAll('text')].forEach((t, i) => list.push({ at: at + '/text' + i, name: 'svg text', text: t.textContent.slice(0, 50), size: num(getComputedStyle(t).fontSize), pseudo: [], svg: null, space: '', cut: false, shown: true, box: false }));
  };
  walk(document.body, '');
  return { list, wide: document.documentElement.scrollWidth - innerWidth };
};
// levain's scale; a size set off it goes to the next one down, 10 px is the least
const SCALE = [10, 12, 14, 16, 20, 24, 28, 32, 36, 40, 44, 48, 60, 72];
const step = v => SCALE.filter(s => s < v).at(-1) ?? 10;

let failed = 0;
const fail = (where, what, list) => { if (!list.length) return; failed++; console.log(`FAIL ${where}: ${what} (${list.length})`); [...new Set(list)].slice(0, 12).forEach(l => console.log('     ' + l)); };
// kept on purpose: the For you button's chevron, a glyph drawn as text; a touch box's own options (T60's 16 px)
const sameSize = n => n.name.startsWith('span.fy-bar-up') || (n.name === 'option' && n.size === 16);
// spacing that follows its text on purpose: the hair before a status line's age (0.12em), the browser's own <option>
// inset, and the track's ring, centred on its name's line
const follows = n => n.name.startsWith('span.status-age') || n.name === 'option' || (n.name.startsWith('svg.ic.st') && n.space === '0 0 0 0 2 2 0 0');
const tally = {};
await Promise.all([1440, 390].map(async width => {
  for (const [frame, query, steps, picture] of SCREENS) {
    const where = frame + ' ' + width, phone = width === 390;
    try {
      const [a, b] = await Promise.all(['before', 'after'].map(async side => {
        const p = await browser.newPage({ viewport: { width, height: phone ? 844 : 900 }, deviceScaleFactor: 2, isMobile: phone, hasTouch: phone, colorScheme: 'dark', reducedMotion: 'reduce' });
        p.phone = phone;
        p.setDefaultTimeout(10000);
        p.on('pageerror', e => { failed++; console.log(`FAIL ${where} ${side}: ${e.message}`); });
        await p.route('**/api/month*', r => r.fulfill({ json: load('month-t471.json') }));
        await p.clock.setFixedTime(new Date(NOW));
        await p.goto(sides[side].url + '/?mode=dark' + query, { waitUntil: 'networkidle' });
        await p.waitForSelector('#rm-startup', { state: 'detached' });
        await show(p, 'Kanban');
        await p.evaluate(() => document.fonts.ready);
        await p.waitForTimeout(1500);
        await steps(p);
        if (!phone) await p.mouse.move(1436, 896);
        await p.waitForTimeout(1200);
        if (picture && pictures) await p.screenshot({ path: `${out}/${frame}-${width}-${side}.png` });
        const got = await p.evaluate(read);
        await p.close();
        return got;
      }));
      const was = new Map(a.list.map(e => [e.at, e]));
      const pairs = b.list.map(e => [was.get(e.at), e]);
      const line = (o, n, x) => `${n.name} "${n.text}" ${x}`;
      fail(where, 'not the same page', a.list.length === b.list.length ? pairs.filter(([o, n]) => o?.name.split('.')[0] !== n.name.split('.')[0]).map(([, n]) => n.name) : [`${a.list.length} elements before, ${b.list.length} after`]);
      const both = pairs.filter(([o]) => o), kept = [], texts = both.filter(([o, n]) => o.size && n.size);
      fail(where, 'text not one step smaller', texts.filter(([o, n]) => {
        if (o.size === 10 && n.size === 10) { kept.push(`10 px: ${n.name.slice(0, 60)}`); return false; }
        if (phone && n.box && o.size === 16 && n.size === 16) { kept.push('16 px touch box: ' + n.name.slice(0, 60)); return false; }
        if (o.size === n.size && sameSize(n)) { kept.push(`${n.size} px: ${n.name}`); return false; }
        (tally[`${o.size} → ${n.size}`] ??= 0); tally[`${o.size} → ${n.size}`]++;
        return n.size !== step(o.size);
      }).map(([o, n]) => line(o, n, `${o.size} → ${n.size}`)));
      fail(where, 'a drawn word (::before, ::after) not a step smaller', both.filter(([o, n]) => o.pseudo.some((v, i) => n.pseudo[i] !== step(v))).map(([o, n]) => line(o, n, `${o.pseudo} → ${n.pseudo}`)));
      fail(where, 'spacing changed', both.filter(([o, n]) => o.space !== n.space && !follows(n)).map(([o, n]) => line(o, n, `${o.space} → ${n.space}`)));
      fail(where, 'an icon changed size', both.filter(([o, n]) => o.svg && n.svg && o.svg.some((v, i) => Math.abs(v - n.svg[i]) > .1)).map(([o, n]) => line(o, n, `${o.svg} → ${n.svg}`)));
      fail(where, 'words newly cut off or running over', both.filter(([o, n]) => n.shown && n.cut && ((n.cut[0] && !o.cut[0]) || (n.cut[1] && !o.cut[1]))).map(([o, n]) => line(o, n, `${o.cut} → ${n.cut}`)));
      if (b.wide > 0) fail(where, 'the page scrolls sideways', [b.wide + ' px']);
      console.log(`${where}: ${texts.length} texts, ${both.length} elements, ${both.filter(([o]) => o.svg).length} drawings compared; kept: ${[...new Set(kept)].join('; ') || 'none'}`);
    } catch (e) { failed++; console.log(`FAIL ${where}: ${e.message.split('\n').slice(0, 4).join(' ')}`); }
  }
}));
console.log('sizes:', Object.entries(tally).sort((x, y) => parseFloat(x[0]) - parseFloat(y[0])).map(([k, n]) => `${k} (${n})`).join(', '));
await browser.close();
for (const s of Object.values(sides)) s.server.kill();
fs.rmSync(file);
console.log(failed ? `FAILED: ${failed}` : 'PASS');
process.exit(failed ? 1 : 0);
