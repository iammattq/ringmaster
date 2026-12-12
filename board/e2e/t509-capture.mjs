#!/usr/bin/env node
// T509 step 3: a look shows the concepts its card names (core/concepts.mjs lookConcepts): a design-intent change called
// out at the top, and below the pictures each concept's state, the member's words, and its diff on the branch. On the
// fixture server (fixture-server.mjs) with one look added, L21: the fixture's L7 (an After and its target) with two
// concepts, one updated (design intent, a diff) and one unchanged. Two frames of L21's window, the same on both sides:
//   node e2e/t509-capture.mjs <out> <dist> [before|after]
//   look-<w>-<theme>-top-<phase>.png      the window as it opens (the call-out above the what)
//   look-<w>-<theme>-bottom-<phase>.png   its body scrolled to the end (the concepts)
// at 1440 x 900 (2x) dark and 402 x 874 (3x, a phone) light. PASS/FAIL lines (after only; `before`, main's page, logs
// NOTE lines); exits non-zero on a FAIL or a page error.
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [outArg, distArg, phaseArg = 'after'] = process.argv.slice(2);
if (!outArg || !distArg) { console.error('usage: t509-capture.mjs <out> <dist> [before|after]'); process.exit(2); }
const out = path.resolve(outArg), after = phaseArg === 'after';
fs.mkdirSync(out, { recursive: true });
const here = path.dirname(new URL(import.meta.url).pathname);
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
let fails = 0;
const must = (ok, l, extra) => { if (!ok && after) fails++; console.log((ok ? 'PASS ' : after ? 'FAIL ' : 'NOTE (before) ') + l + (extra === undefined ? '' : ' ' + JSON.stringify(extra))); };
const b = await chromium.launch({ executablePath: exe, headless: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 't509-'));

const DIFF = [
  'diff --git a/knowledge/onboarding.md b/knowledge/onboarding.md',
  'index 1a2b3c4..5d6e7f8 100644',
  '--- a/knowledge/onboarding.md',
  '+++ b/knowledge/onboarding.md',
  '@@ -6,7 +6,8 @@ type: flow',
  ' ## What it is',
  ' ',
  '-The first screen asks for a name, then shows the board.',
  '+The first screen shows the board at once; the name is asked',
  '+the first time something is shared.',
  ' ',
  ' ## Why',
  ''].join('\n');
const s = JSON.parse(fs.readFileSync(path.join(here, 'fixture', 'state.json'), 'utf8'));
const L7 = s.queue.look.find(l => l.id === 'L7');
s.queue = { ...s.queue, look: [{ ...L7, id: 'L21', title: 'Onboarding, the name asked later',
  concepts: [
    { file: 'knowledge/onboarding.md', card: 'T9', status: 'updated', intent: true, words: 'the name is asked at the first share, not on the first screen', diff: DIFF },
    { file: 'knowledge/sharing.md', card: 'T9', status: 'unchanged', words: 'sharing works as it did; only when the name is asked moved' },
  ] }, ...s.queue.look] };
fs.writeFileSync(path.join(tmp, 'state.json'), JSON.stringify(s));

const serve = () => {
  const srv = spawn('node', [path.join(here, 'fixture-server.mjs')], { env: { ...process.env, FIXTURE_DIST: path.resolve(distArg), FIXTURE_STATE: path.join(tmp, 'state.json'), FIXTURE_PULSE_MS: '0' }, stdio: ['ignore', 'pipe', 'inherit'] });
  return new Promise((res, rej) => { srv.stdout.once('data', d => { const port = /localhost:(\d+)/.exec(String(d))?.[1]; port ? res({ srv, base: `http://localhost:${port}/` }) : rej(new Error('no port: ' + d)); }); srv.once('exit', () => rej(new Error('fixture server exited'))); });
};
const FRAMES = [{ w: 1440, h: 900, scale: 2, theme: 'dark' }, { w: 402, h: 874, scale: 3, theme: 'light', phone: true }];
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const errors = [];
try {
  for (const { w, h, scale, theme, phone } of FRAMES) {
    const name = `${w}-${theme}`;
    const { srv, base } = await serve();
    const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: scale, ...(phone ? { isMobile: true, hasTouch: true, userAgent: IPHONE } : {}), colorScheme: theme, reducedMotion: 'reduce' });
    const p = await ctx.newPage();
    p.on('pageerror', e => errors.push(`${name}: ${e.message}`));
    try {
      await p.goto(`${base}?mode=${theme}`, { waitUntil: 'networkidle' });
      await p.locator('#rm-startup').waitFor({ state: 'detached', timeout: 20000 }).catch(() => {});
      await p.evaluate(() => document.fonts.ready); await pause(800);
      if (!phone) await p.mouse.move(w - 4, h - 4);
      await p.evaluate(() => dispatchEvent(new CustomEvent('rm-open', { detail: 'L21' }))); await pause(1200);
      await p.evaluate(() => Promise.all([...document.querySelectorAll('[role="dialog"] img')].map(i => i.decode().catch(() => {}))));
      await pause(300);
      const m = await p.evaluate(() => {
        const d = [...document.querySelectorAll('[role="dialog"]')].at(-1);
        const box = d?.querySelector('[data-dialog-scroll]');
        const intent = d?.querySelector('[data-concept-intent]'), what = [...(d?.querySelectorAll('p') ?? [])].find(e => /^The first onboarding screen/.test(e.textContent ?? ''));
        const pre = d?.querySelector('[data-concept-diff]');
        const lines = [...(pre?.querySelectorAll('span') ?? [])].map(sp => ({ t: sp.textContent, c: getComputedStyle(sp).color }));
        return { dialog: !!d, intent: intent?.textContent ?? null, intentAbove: !!intent && !!what && (intent.compareDocumentPosition(what) & Node.DOCUMENT_POSITION_FOLLOWING) > 0,
          states: [...(d?.querySelectorAll('[data-concept]') ?? [])].map(e => [e.getAttribute('data-concept'), e.textContent]),
          diffLines: lines.map(l => l.t), added: lines.find(l => l.t.startsWith('+'))?.c, removed: lines.find(l => l.t.startsWith('-'))?.c, plain: lines.find(l => l.t.startsWith(' '))?.c,
          // T539: a concept's change as Was and Now, plain words: each change's captions, and no diff, sign or monospace
          changes: [...(d?.querySelectorAll('[data-concept-change]') ?? [])].map(c => [...c.querySelectorAll('[data-change]')].map(x => x.getAttribute('data-change'))),
          signs: [...(d?.querySelectorAll('[data-concept-change] p, [data-concept-change] li') ?? [])].some(e => /^[+-]|^@@/.test(e.textContent ?? '')),
          mono: [...(d?.querySelectorAll('[data-concepts] *') ?? [])].some(e => /mono/i.test(getComputedStyle(e).fontFamily)),
          preWide: pre ? pre.scrollWidth > pre.clientWidth + 1 && getComputedStyle(pre).overflowX !== 'auto' : false, pageWide: document.documentElement.scrollWidth > innerWidth, scroll: !!box };
      });
      await p.screenshot({ path: `${out}/look-${name}-top-${phaseArg}.png` });
      await p.evaluate(() => { const box = [...document.querySelectorAll('[role="dialog"]')].at(-1)?.querySelector('[data-dialog-scroll]'); if (box) box.scrollTop = box.scrollHeight; });
      await pause(300);
      await p.screenshot({ path: `${out}/look-${name}-bottom-${phaseArg}.png` });
      console.log(`${name}: ${JSON.stringify(m)}`);
      must(m.dialog, `${name}: L21 opened`);
      must(!!m.intent && /Design intent changes/.test(m.intent) && /onboarding/.test(m.intent) && m.intentAbove, `${name}: the design-intent change is called out above the what`, m.intent);
      must(m.states.length === 2 && m.states[0][0] === 'updated' && m.states[1][0] === 'unchanged' && /sharing works as it did/.test(m.states[1][1]), `${name}: each concept shows its state and the member's words`, m.states);
      // T539: the change is Was and Now in plain words (before, main's page: the diff, its lines coloured)
      must(m.changes.length > 0 && m.changes.every(c => c.length > 0) && m.diffLines.length === 0, `${name}: each change shows as Was and Now (or New, Removed), not a diff`, { changes: m.changes, diffLines: m.diffLines.length });
      must(!m.signs && !m.mono && !m.added && !m.removed, `${name}: no + or -, no monospace, no added or removed colours`, { signs: m.signs, mono: m.mono });
      must(!m.preWide && !m.pageWide, `${name}: nothing scrolls the page sideways`);
    } finally { await ctx.close(); srv.kill(); }
  }
  must(errors.length === 0, 'no page errors', errors);
} finally { await b.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
console.log(`t509-capture ${phaseArg}: ${fails ? fails + ' FAIL' : 'all PASS'}`);
process.exit(fails ? 1 : 0);
