// T863: Levain v0.17.0 -> v0.19.0. Run from board/ on the PC (t863-pc.sh, which builds both: BEFORE_DIST is main's,
// dist this branch's). Each screen is opened the same way on both builds, still (reduced motion, the clock pinned), then
// compared element by element (colours, type, shadow, border, place) and pixel by pixel. The screens in `shots` are also
// photographed, <name>-<mode>-{before,after}.png at 1440x900 @2x; the others only compared. checks.txt says what differs.
// `--shots task,park`: only these are photographed.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import { chromium } from 'playwright-core';

const out = process.env.HEAVY_OUT, at = process.argv.indexOf('--shots'), only = at < 0 ? null : process.argv[at + 1].split(',');
const load = f => JSON.parse(fs.readFileSync(`e2e/fixture/${f}.json`, 'utf8'));
const pause = ms => new Promise(r => setTimeout(r, ms));

// the ideas board with a look over its decide, a To do note on an idea, two notices in the bell, a PM to switch
const ideas = load('ideas'), pair = load('pair');
ideas.queue = { ...ideas.queue, decide: [...pair.decide, ...ideas.queue.decide], look: [...pair.look, ...ideas.queue.look] };
ideas.todo = [{ id: 'T640', at: '2026-12-02T15:00:00.000Z', text: 'Mirror tiles that bounce light back' }];
ideas.ideas.find(i => i.id === 'Q715').track.Cards.push({ text: 'T640 · Mirror tiles', open: { kind: 'card', id: 'T640' } });
ideas.sync = { ...ideas.sync, ok: false };
ideas.doorbell = { ...ideas.doorbell, current: 'f6e5d4c3b2', behind: true };
ideas.pmConfig = { harness: 'codex' };
ideas.featureDefault = { agent: 'codex', model: 'gpt-6.3-astra', effort: 'high' };
ideas.pm = { state: 'idle', since: Date.parse(ideas.recordedAt), tokens: null, cost: null, harness: 'codex' };
ideas.harnesses = { claude: true, agy: true, codex: true };
const states = { ideas, chat: load('ideas-chat'), first: load('state') };

const press = (sel, wait = 900) => async p => { await p.locator(sel).filter({ visible: true }).first().click(); await pause(wait); };
const chat = id => async p => { await p.locator(`[data-pane="chat"][data-idea="${id}"]`).waitFor(); await pause(500); };
const add = tab => async p => { await press('[data-fab-trigger]')(p); await p.locator('[data-add-tabs]').getByRole('radio', { name: tab, exact: true }).click(); await pause(700); };
const shown = async p => { await p.getByRole('dialog').first().waitFor(); await pause(1200); };
const flow = press('[data-flow-switch] [role="tab"] >> nth=1', 1500), kanban = press('[data-flow-switch] [role="tab"] >> nth=0', 1500), panel = async p => { await flow(p); await press('[data-pm-stop]', 1200)(p); };
const S = (name, state, query, steps = [], opt = {}) => ({ name, state, query, steps, modes: ['light', 'dark'], width: 1440, ...opt });
const L = { shots: ['light'] }, LD = { shots: ['light', 'dark'] };
const screens = [
  S('task', 'ideas', 'tab=idea&idea=Q715', [chat('Q715'), press('[data-track-item="card"][data-id="T523"]')], L),
  S('look', 'ideas', 'tab=project&open=L8', [shown], L),
  S('add-window', 'ideas', 'tab=project', [press('[data-fab-trigger]')], L),
  S('park', 'chat', 'tab=idea&idea=Q925', [chat('Q925'), press('[data-park]')], L),
  S('bell', 'ideas', 'tab=project', [press('[data-notify] > button')], LD),
  S('note', 'ideas', 'tab=idea&idea=Q715', [chat('Q715'), press('[data-track-item="card"][data-id="T640"]')], LD),
  S('chat', 'chat', 'tab=idea&idea=Q925', [chat('Q925')], LD),
  S('add-menu', 'ideas', 'tab=project', [add('Feature'), press('[data-feature-pick-trigger]')], LD),
  // compared, never photographed
  S('pm-harness', 'ideas', 'tab=project', [panel, press('[data-pm-harness-trigger]')]),
  S('pool', 'ideas', 'tab=project', [panel, press('[data-pool-row]')]),
  S('concept', 'ideas', 'tab=idea&idea=Q715', [chat('Q715'), press('[data-track-item="concept"]')]),
  S('project', 'ideas', 'tab=project'), S('first', 'first', ''), S('kanban', 'ideas', 'tab=project', [kanban]), S('flow', 'ideas', 'tab=project', [flow]), S('metrics', 'first', 'tab=metrics'),
  ...['Q930', 'Q924', 'Q923', 'Q910', 'Q909', 'T640'].map(id => S('chat-' + id, 'chat', 'tab=idea&idea=' + id, [chat(id)])),
  S('phone-project', 'ideas', 'tab=project', [], { width: 402 }), S('phone-chat', 'chat', 'tab=idea&idea=Q925', [chat('Q925')], { width: 402 }),
  S('phone-park', 'chat', 'tab=idea&idea=Q925', [chat('Q925'), press('[data-park]')], { width: 402 }), S('phone-look', 'ideas', 'tab=project&open=L8', [shown], { width: 402 }), S('decide', 'first', 'open=D13', [shown]),
];

const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(f => f && fs.existsSync(f));
const browser = await chromium.launch({ executablePath });
const servers = [], lines = [];
const say = s => { lines.push(s); console.log(s); };
const serve = async (side, name) => {
  const file = `${out}/t863-${side}-${name}.json`;
  fs.writeFileSync(file, JSON.stringify(states[name]));
  const env = { ...process.env, FIXTURE_STATE: file, FIXTURE_NOW: states[name].recordedAt, FIXTURE_PULSE_MS: '0', ...(side === 'before' ? { FIXTURE_DIST: process.env.BEFORE_DIST } : {}) };
  const s = spawn(process.execPath, ['e2e/fixture-server.mjs'], { env, stdio: ['ignore', 'pipe', 'inherit'] });
  servers.push(s);
  const url = String((await once(s.stdout, 'data'))[0]).match(/http:\S+/)[0];
  fs.rmSync(file);
  return url;
};
// every shown element's look, in document order, with a name to say it by
const read = p => p.evaluate(() => [...document.querySelectorAll('body *')].filter(e => e.checkVisibility() && !e.closest('svg svg, head')).map(e => {
  const c = getComputedStyle(e), r = e.getBoundingClientRect();
  const own = [...e.childNodes].filter(n => n.nodeType === 3).map(n => n.data).join('').trim();
  return { who: e.tagName.toLowerCase() + '.' + String(e.getAttribute('class') ?? '').slice(0, 70), text: own.slice(0, 40), caption: /type-caption/.test(e.getAttribute('class') ?? ''),
    look: { color: own || e.matches('input,textarea') ? c.color : '', size: c.fontSize, weight: c.fontWeight, line: c.lineHeight, fill: c.backgroundColor, edge: c.borderTopWidth === '0px' ? '' : c.borderTopColor, shadow: c.boxShadow },
    box: [r.left, r.top, r.width, r.height].map(n => Math.round(n * 2) / 2).join(' ') };
}));
const open = async (url, s, mode) => {
  const phone = s.width < 500;
  const ctx = await browser.newContext({ viewport: { width: s.width, height: phone ? 874 : 900 }, deviceScaleFactor: 2, colorScheme: mode, reducedMotion: 'reduce', isMobile: phone, hasTouch: phone });
  const p = await ctx.newPage();
  p.setDefaultTimeout(10000);
  const errors = []; p.on('pageerror', e => errors.push(e.message));
  try {
    await p.clock.setFixedTime(new Date(states[s.state].recordedAt));
    await p.goto(`${url}/?mode=${mode}&${s.query}`, { waitUntil: 'networkidle' });
    await p.evaluate(() => document.fonts.ready);
    await p.waitForSelector('#rm-startup', { state: 'detached' });
    await pause(1200);
    for (const step of s.steps) await step(p);
    await p.mouse.move(2, 2); await pause(500);
    const png = await p.screenshot({ animations: 'disabled', caret: 'hide' });
    return { png, all: await read(p), errors };
  } finally { await ctx.close(); }
};
const differ = await browser.newPage();
// `boxes`: the elements that changed; `rest`, the differing pixels outside all of them, and where
const pixels = (a, b, boxes) => differ.evaluate(async ([pics, boxes]) => {
  const [x, y] = await Promise.all(pics.map(async s => { const i = new Image(); i.src = 'data:image/png;base64,' + s; await i.decode(); const c = new OffscreenCanvas(i.width, i.height).getContext('2d'); c.drawImage(i, 0, 0); return c.getImageData(0, 0, i.width, i.height); }));
  if (x.width !== y.width || x.height !== y.height) return { n: -1 };
  const known = new Uint8Array(x.width * x.height);
  for (const [bl, bt, bw, bh] of boxes) for (let j = Math.max(0, Math.floor(bt * 2) - 6); j < Math.min(x.height, (bt + bh) * 2 + 6); j++) known.fill(1, j * x.width + Math.max(0, Math.floor(bl * 2) - 6), j * x.width + Math.max(0, Math.min(x.width, Math.ceil((bl + bw) * 2) + 6)));
  const rest = {}; let n = 0, l = 1e9, t = 1e9, r = -1, b = -1;
  for (let i = 0; i < x.data.length; i += 4) {
    if (Math.max(Math.abs(x.data[i] - y.data[i]), Math.abs(x.data[i + 1] - y.data[i + 1]), Math.abs(x.data[i + 2] - y.data[i + 2])) < 4) continue;
    n++; const px = i / 4, cx = px % x.width, cy = Math.floor(px / x.width); l = Math.min(l, cx); r = Math.max(r, cx); t = Math.min(t, cy); b = Math.max(b, cy);
    if (!known[px]) { const k = `${Math.floor(cx / 80) * 40},${Math.floor(cy / 80) * 40}`; rest[k] = (rest[k] ?? 0) + 1; }
  }
  return { n, rest, at: n ? [l / 2, t / 2, r / 2, b / 2] : null };
}, [[a.toString('base64'), b.toString('base64')], boxes]);

try {
  const urls = {};
  for (const side of ['before', 'after']) for (const name of Object.keys(states)) urls[side + name] = await serve(side, name);
  for (const s of screens) for (const mode of s.modes) {
    // a pixel that differs outside what changed is taken again, twice at most: timing goes, a real change stays
    for (let tries = 1; tries <= 3; tries++) try {
      const [a, b] = await Promise.all(['before', 'after'].map(side => open(urls[side + s.state], s, mode)));
      if (s.shots?.includes(mode) && (!only || only.includes(s.name))) for (const [side, f] of [['before', a], ['after', b]]) fs.writeFileSync(`${out}/${s.name}-${mode}-${side}.png`, f.png);
      const found = new Map(), boxes = [];
      if (a.all.length === b.all.length) a.all.forEach((x, i) => {
        const y = b.all[i], changed = Object.keys(x.look).filter(k => x.look[k] !== y.look[k]).map(k => `${k} ${x.look[k] || 'none'} -> ${y.look[k] || 'none'}`);
        if (x.box !== y.box) changed.push(`box ${x.box} -> ${y.box}`);
        // a dialog's own line is at its edge: only that ring is known, not all it holds
        const dialog = /my-auto/.test(y.who), nums = y.box.split(' ').map(Number);
        if (changed.length && dialog) { const [dl, dt, dw, dh] = nums; boxes.push([dl, dt, dw, 1], [dl, dt + dh - 1, dw, 1], [dl, dt, 1, dh], [dl + dw - 1, dt, 1, dh], [dl, dt, 14, 14], [dl + dw - 14, dt, 14, 14], [dl, dt + dh - 14, 14, 14], [dl + dw - 14, dt + dh - 14, 14, 14]); }
        else if (changed.some(c => !/^shadow/.test(c))) boxes.push(nums, x.box.split(' ').map(Number));
        if (changed.length) { const key = `${x.caption ? 'caption ' : ''}${y.who} | ${changed.join('; ')}`; found.set(key, [...(found.get(key) ?? []), x.text]); }
      });
      const px = await pixels(a.png, b.png, boxes);
      if (Object.keys(px.rest ?? {}).length && tries < 3) continue;
      say(`\n== ${s.name} ${mode} ${s.width}: ${px.n} pixels differ, outside what's listed ${JSON.stringify(px.rest)}, take ${tries};${px.at ? ' in ' + px.at.join(' ') : ''}; elements ${a.all.length} / ${b.all.length}${a.errors.length + b.errors.length ? '; page errors ' + JSON.stringify([a.errors, b.errors]) : ''}`);
      tries = 3;
      for (const [k, t] of found) say(`  ${k}  x${t.length} ${JSON.stringify(t.filter(Boolean).slice(0, 2))}`);
    } catch (e) { say(`\n== ${s.name} ${mode}: FAILED ${String(e.message).split('\n').slice(0, 3).join(' ')}`); process.exitCode = 1; tries = 3; }
  }
} finally { fs.writeFileSync(`${out}/checks.txt`, lines.join('\n').trim() + '\n'); servers.forEach(s => s.kill()); await browser.close(); }
