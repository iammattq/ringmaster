#!/usr/bin/env node
// T541 step 8: what no single pane card could check, measured across the finished board's panes on the `ideas`
// fixture, at 1440×900 and 402×874, light and dark: one amber (the Ideas list's badge, the chat's event, the track,
// the kanban's card, Your work), one chip (the idea chip wherever it shows), the same head height, padding and radius
// on every column, the same type size for the same role, one empty-line style, one hover and one focus ring.
//   node e2e/t541-panes.mjs <out>        (from board/, the page built; on the PC as a capture job:
//   ringmaster heavy t541-panes --kind capture --on pc --out <out> -- sh -c 'cd board && pnpm build && node e2e/t541-panes.mjs ../<out>')
// Writes <out>/panes-<width>-<theme>.json (every value read) and prints PASS/FAIL per check.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import { boardUrl, serve, SIZES, THEMES } from './shape-capture.mjs';

const chromiumPath = () => {
  const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium', '/usr/bin/google-chrome'].find(p => p && fs.existsSync(p));
  if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
  return exe;
};
const pause = ms => new Promise(r => setTimeout(r, ms));
const out = process.argv[2];
if (!out) { console.error('usage: node e2e/t541-panes.mjs <out>'); process.exit(2); }
fs.mkdirSync(out, { recursive: true });

const results = [];
const ok = (name, pass, got) => results.push(`${pass ? 'PASS' : 'FAIL'} ${name}${pass ? '' : ` (${JSON.stringify(got)})`}`);
const same = vals => new Set(vals.map(v => JSON.stringify(v))).size <= 1;
const startup = p => p.waitForSelector('#rm-startup', { state: 'detached', timeout: 15000 }).catch(() => {});

async function view(p, v) {
  const name = v === 'idea' ? 'Features' : 'Project';
  await p.locator('[role="tablist"][aria-label="Board"] [role="tab"], [data-view-switch] [role="radio"]').filter({ hasText: new RegExp(`^${name}$`) }).first().click();
  await pause(1600);
}

/** Everything read in one view: the columns' heads and boxes, the amber, the chips, the roles' type, the empty lines. */
const read = p => p.evaluate(() => {
  const cs = el => getComputedStyle(el);
  const where = el => el.closest('[data-pane]')?.getAttribute('data-pane') ?? (el.closest('[data-work-box]') ? 'your-work' : el.closest('.column')?.querySelector('h2,h3')?.textContent?.trim() ?? '?');
  const visible = el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const columns = [...document.querySelectorAll('.column')].filter(visible).map(c => {
    const head = c.firstElementChild, s = cs(c), h = head ? cs(head) : null;
    return { title: c.querySelector('h2,h3')?.textContent?.trim(), chat: !!c.querySelector('[data-chat-title]'), headHeight: Math.round(head?.getBoundingClientRect().height ?? 0),
      headPad: h && `${h.paddingTop} ${h.paddingRight} ${h.paddingBottom} ${h.paddingLeft}`, radius: s.borderRadius, pad: `${s.paddingTop} ${s.paddingRight} ${s.paddingBottom} ${s.paddingLeft}`, bg: s.backgroundColor,
      titleType: (() => { const t = c.querySelector('h2,h3'); return t && `${cs(t).fontSize}/${cs(t).lineHeight} ${cs(t).fontWeight}`; })() };
  });
  const amber = [
    ...[...document.querySelectorAll('.rm-idea-badge[data-you]')].map(e => ['list badge', cs(e).color]),
    ...[...document.querySelectorAll('.chat-event[data-you]')].map(e => ['chat event', cs(e).borderTopColor]),
    ...[...document.querySelectorAll('.track-note.you, .track-you, .track-live.you')].map(e => ['track', cs(e).color]),
    ...[...document.querySelectorAll('.kb-you-line')].map(e => ['kanban card', cs(e).color]),
    ...[...document.querySelectorAll('[data-work-box] [data-status-line="you"], [data-work-box] .flag.you, [data-work-box] .you')].map(e => ['your work', cs(e).color]),
    ...[...document.querySelectorAll('.count.you')].map(e => ['count', cs(e).color]),
  ].filter(([, c]) => c && c !== 'rgba(0, 0, 0, 0)');
  const chips = [...document.querySelectorAll('button.cat[data-idea]')].filter(visible).map(e => { const s = cs(e); return { where: where(e), font: `${s.fontSize}/${s.lineHeight} ${s.fontWeight}`, height: e.getBoundingClientRect().height, pad: `${s.paddingLeft} ${s.paddingRight}`, radius: s.borderRadius, border: `${s.borderTopWidth} ${s.borderTopStyle} ${s.borderTopColor}`, color: s.color, bg: s.backgroundColor }; });
  const type = sel => [...document.querySelectorAll(sel)].filter(visible).map(e => ({ where: where(e), font: `${cs(e).fontSize}/${cs(e).lineHeight} ${cs(e).fontWeight}` }));
  // the Ideas list's row title is its own role: 13px/600 in the prototype (T506-prototype.html `.idea b`), not a card's
  const roles = { 'card title': type('[data-card-title], .kb-card-title'), 'idea row title': type('.rm-idea-title'), 'card meta (id)': type('.card .code, .rm-idea-id, [data-card-code]') };
  const empty = [...document.querySelectorAll('[data-empty-line], [data-ideas-none]')].filter(visible).map(e => { const s = cs(e); return { where: where(e), text: e.textContent.trim().slice(0, 40), font: `${s.fontSize}/${s.lineHeight} ${s.fontWeight}`, color: s.color, style: s.fontStyle }; });
  // not lines in a column, so read on their own: the chat's centred prompt (T538's look) and Your work's dashed placeholder card
  const prompts = [...document.querySelectorAll('[data-chat-empty], [data-empty-stack]')].filter(visible).map(e => { const s = cs(e); return { where: where(e), text: e.textContent.trim().slice(0, 40), font: `${s.fontSize}/${s.lineHeight} ${s.fontWeight}`, color: s.color }; });
  return { columns, amber, chips, roles, empty, prompts };
});

/** The focus ring and the hover of the first card-like button in each pane, as the keyboard and the mouse leave them. */
async function rings(p) {
  const targets = await p.evaluate(() => {
    const visible = el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.top >= 0 && r.bottom <= innerHeight; };
    const panes = [['your work', '[data-work-box] button, [data-work-box] [tabindex="0"]'], ['ideas', '[data-pane="ideas"] .rm-idea-title'],
      ['track', '[data-pane="track"] button[data-track-item]'], ['kanban', '.column [data-open-on-tap], .column [data-id] [tabindex="0"]'], ['chat', '[data-pane="chat"] button']];
    return panes.map(([name, sel]) => { const el = [...document.querySelectorAll(sel)].find(visible); if (!el) return null; el.setAttribute('data-t541-ring', name); return name; }).filter(Boolean);
  });
  const got = {};
  for (const name of targets) {
    const sel = `[data-t541-ring="${name}"]`;
    await p.keyboard.press('Tab'); // keyboard modality, so focus() shows :focus-visible
    await p.locator(sel).focus(); await pause(150);
    // the ring is an outline, a 2px spread box-shadow, or (an Ideas row) its ::after's outline: read whichever is drawn
    const focus = await p.locator(sel).evaluate(e => {
      const fv = e.matches(':focus-visible');
      const ring = s => s.outlineStyle !== 'none' && s.outlineStyle !== 'auto' ? `${s.outlineWidth} ${s.outlineColor}` : (s.boxShadow.match(/(rgba?\([^)]*\)|oklch\([^)]*\)) 0px 0px 0px (\d+px)(?! inset)/) ?? []).slice(1).reverse().join(' ') || (s.outlineStyle === 'auto' ? 'browser default' : '');
      const what = `${e.tagName.toLowerCase()}.${[...e.classList].join('.')}`;
      return { what, fv, ring: ring(getComputedStyle(e)) || ring(getComputedStyle(e, '::after')) || 'none' };
    });
    await p.locator(sel).evaluate(e => e.blur());
    const before = await p.locator(sel).evaluate(e => getComputedStyle(e.closest('.card') ?? e).backgroundColor);
    await p.locator(sel).hover(); await pause(250);
    const after = await p.locator(sel).evaluate(e => getComputedStyle(e.closest('.card') ?? e).backgroundColor);
    await p.mouse.move(0, 0); await pause(150);
    got[name] = { focus, hover: before === after ? 'none' : `${before} → ${after}` };
  }
  return got;
}

const server = await serve();
const browser = await chromium.launch({ executablePath: chromiumPath(), headless: true });
try {
  for (const size of SIZES) for (const theme of THEMES) {
    const tag = `${size.width}-${theme}`, phone = size.width < 500;
    const ctx = await browser.newContext({ viewport: size, colorScheme: theme, deviceScaleFactor: 1 });
    const p = await ctx.newPage();
    p.setDefaultTimeout(8000);
    await fetch(`${server.base}/__fixture/reset`, { method: 'POST' }).catch(() => {});
    await p.goto(boardUrl(server.base, theme, 'ideas'), { waitUntil: 'networkidle' });
    await startup(p); await pause(1700);
    const seen = {};
    for (const v of ['idea', 'project']) {
      await view(p, v);
      if (phone) {
        // the phone shows one column at a time: read each by its pill
        seen[v] = [];
        const pills = await p.locator('[data-pills] nav button').count();
        for (let i = 0; i < pills; i++) { await p.locator('[data-pills] nav button').nth(i).click(); await pause(800); seen[v].push(await read(p)); }
      } else seen[v] = [await read(p)];
      seen[v + ' rings'] = phone ? null : await rings(p);
    }
    // the empty lines: the same board with nothing in it
    await p.goto(boardUrl(server.base, theme, 'ideas-empty'), { waitUntil: 'networkidle' }); await startup(p); await pause(1700);
    const empties = [], prompts = [];
    for (const v of ['idea', 'project']) {
      await view(p, v);
      if (phone) { const n = await p.locator('[data-pills] nav button').count(); for (let i = 0; i < n; i++) { await p.locator('[data-pills] nav button').nth(i).click(); await pause(800); const r = await read(p); empties.push(...r.empty); prompts.push(...r.prompts); } }
      else { const r = await read(p); empties.push(...r.empty); prompts.push(...r.prompts); }
    }
    await ctx.close();
    fs.writeFileSync(path.join(out, `panes-${tag}.json`), JSON.stringify({ seen, empties, prompts }, null, 2));

    const all = Object.entries(seen).filter(([k]) => !k.endsWith('rings')).flatMap(([, v]) => v);
    const amber = all.flatMap(r => r.amber);
    ok(`${tag}: one amber across ${[...new Set(amber.map(a => a[0]))].join(', ')}`, amber.length > 0 && same(amber.map(a => a[1])), amber);
    const chips = all.flatMap(r => r.chips).map(({ where, ...c }) => c);
    const hs = chips.map(c => c.height);
    ok(`${tag}: one chip (${chips.length} seen; height ${Math.min(...hs).toFixed(1)}-${Math.max(...hs).toFixed(1)})`, chips.length > 0 && same(chips.map(({ height, ...c }) => c)) && Math.max(...hs) - Math.min(...hs) < 1, chips);
    if (!phone) for (const v of ['idea', 'project']) {
      const cols = seen[v][0].columns;
      // the chat's head is two lines (its label over the title), as the prototype's is (T506-prototype.html line 115)
      const heads = cols.filter(c => c.title && !c.chat);
      ok(`${tag} ${v}: the same head height on every one-line column head (${heads.map(c => c.title).join(', ')})`, same(heads.map(c => c.headHeight)), cols.map(c => [c.title, c.headHeight]));
      ok(`${tag} ${v}: the same column padding and radius`, same(cols.map(c => [c.pad, c.radius])), cols.map(c => [c.title, c.pad, c.radius]));
      ok(`${tag} ${v}: the same column title type`, same(cols.map(c => c.titleType)), cols.map(c => [c.title, c.titleType]));
      const r = seen[v + ' rings'];
      ok(`${tag} ${v}: one focus ring (${Object.keys(r).join(', ')})`, same(Object.values(r).map(x => x.focus.ring)), Object.fromEntries(Object.entries(r).map(([k, x]) => [k, x.focus])));
    }
    const titles = all.flatMap(r => r.roles['card title']);
    ok(`${tag}: one card-title type (${[...new Set(titles.map(t => t.where))].join(', ')})`, same(titles.map(t => t.font)), [...new Set(titles.map(t => `${t.where}: ${t.font}`))]);
    const rows = all.flatMap(r => r.roles['idea row title']);
    ok(`${tag}: one idea-row title type (${rows[0]?.font})`, rows.length > 0 && same(rows.map(t => t.font)), [...new Set(rows.map(t => t.font))]);
    ok(`${tag}: one empty-line style (${[...new Set(empties.map(e => e.where))].join(', ')})`, empties.length > 0 && same(empties.map(({ font, color, style }) => [font, color, style])), empties.map(e => `${e.where} "${e.text}": ${e.font} ${e.color} ${e.style}`));
  }
} catch (e) { results.push(`FAIL stopped: ${String(e.message).split('\n')[0]}`); }
await browser.close(); server.stop();
console.log(results.join('\n'));
process.exit(results.some(r => r.startsWith('FAIL')) ? 1 : 0);
