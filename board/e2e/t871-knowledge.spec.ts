// T871: Product, Knowledge and Metrics at the top, and Knowledge's documents and their reader, in a browser on the PC. It
// builds this tree (and the commit it is compared with), then runs, side by side: every old link on both builds, the
// checks jsdom can't make (widths, scrolling, the marked section, focus), and a round trip on the real board server.
//   ringmaster heavy t871-capture --kind capture --on pc --out <dir> node board/e2e/t871-knowledge.spec.ts <base commit>
// `--shots list,reader`: only the frames whose name starts with one of these. `--check`: no pictures.
// Frames: <frame>-<width>-<mode>-{before,after}.png. Knowledge has no before: the base has no such screen.
import assert from 'node:assert/strict';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { parseDoc } from '../../core/knowledge-docs.mjs';

const root = path.resolve(import.meta.dirname, '../..'), args = process.argv.slice(2), base = args[0]?.startsWith('--') ? undefined : args[0];
const out = process.env.HEAVY_OUT, check = args.includes('--check') || !out;
const at = args.indexOf('--shots'), only = at < 0 ? null : args[at + 1].split(',');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 't871-'));
const pause = (ms: number) => new Promise(r => setTimeout(r, ms));
const stops: (() => unknown)[] = [() => fs.rmSync(tmp, { recursive: true, force: true })];
const DOCS = path.join(root, 'board/e2e/fixture/knowledge'), DOC = 'light-and-mirrors', CODE_RULE = 'eight-bounces';
const documents = fs.readdirSync(DOCS).sort().map(f => parseDoc(fs.readFileSync(path.join(DOCS, f), 'utf8'), f.slice(0, -3)));
const state = JSON.parse(fs.readFileSync(path.join(root, 'board/e2e/fixture/ideas.json'), 'utf8'));
type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any

async function build(dir: string) {
  await promisify(execFile)('sh', ['-c', 'pnpm install --frozen-lockfile --silent && pnpm build'], { cwd: path.join(dir, 'board'), maxBuffer: 1e8 })
    .catch(e => { throw new Error(`the build in ${dir} failed:\n${String(e.stdout).slice(-3000)}${String(e.stderr).slice(-1000)}`); });
  return path.join(dir, 'board/dist');
}
/** The sample project's board on a build. */
async function serve(dist: string, side: string) {
  const file = path.join(tmp, side + '.json');
  fs.writeFileSync(file, JSON.stringify(state));
  const server = spawn(process.execPath, ['e2e/fixture-server.mjs'], { cwd: path.join(root, 'board'), env: { ...process.env, FIXTURE_DIST: dist, FIXTURE_STATE: file, FIXTURE_NOW: state.recordedAt, FIXTURE_PULSE_MS: '0' }, stdio: ['ignore', 'pipe', 'inherit'] });
  stops.unshift(() => server.kill());
  return String((await once(server.stdout, 'data'))[0]).match(/http:\S+/)![0];
}

let browser: Any;
const urls: Record<string, string> = {};
async function open(side: string, width: number, mode: string, search: string, { still = true, url = urls[side], real = false } = {}) {
  const phone = width < 500;
  const ctx = await browser.newContext({ viewport: { width, height: phone ? 874 : 900 }, deviceScaleFactor: 2, colorScheme: mode, reducedMotion: still ? 'reduce' : 'no-preference', isMobile: phone, hasTouch: phone });
  const p = await ctx.newPage();
  p.setDefaultTimeout(8000);
  p.on('pageerror', (e: Error) => { console.error('page error', side, width, mode, e.message); process.exitCode = 1; });
  if (!real) {
    await p.route('**/api/knowledge-docs*', (r: Any) => r.fulfill({ json: { ok: true, documents } }));
    await p.clock.setFixedTime(new Date(state.recordedAt));
  }
  await p.goto(`${url}/?mode=${mode}${search}`, { waitUntil: 'load' });
  await p.evaluate(() => document.fonts.ready);
  await p.waitForSelector('#rm-startup', { state: 'detached' });
  await pause(700);
  const press = async (sel: string) => { const l = p.locator(sel).first(); await (phone ? l.tap() : l.click()); await pause(still ? 350 : 1100); };
  return { p, phone, press, close: () => ctx.close() };
}
type Page = Awaited<ReturnType<typeof open>>;
const row = (slug: string) => `[data-doc-row="${slug}"] [data-opens]`;
const top = (name: string) => `[data-top-tabs] [role="tab"]:has-text("${name}")`;
const read = async (s: Page) => { await s.press(row(DOC)); await s.p.locator('[data-doc-reader]').waitFor(); };

const KNOWLEDGE = '&tab=knowledge';
const FRAMES: Record<string, { search?: string; before?: false; go?: (s: Page) => Promise<unknown> }> = {
  product: { search: '&tab=idea' }, menu: { go: s => s.press('[data-menu-button]') },
  list: { search: KNOWLEDGE, before: false }, reader: { search: KNOWLEDGE, before: false, go: read },
  rule: { search: KNOWLEDGE, before: false, go: async s => { await read(s); await s.p.locator(`[data-doc-rule="${CODE_RULE}"]`).evaluate((e: Element) => { const box = e.closest('[data-phone]') ? window : e.closest('.rm-doc-page')!; box.scrollBy(0, e.getBoundingClientRect().top - 450); }); } },
  contents: { search: KNOWLEDGE, before: false, go: async s => { await read(s); await s.press('[data-doc-tabs] [role="tab"]:has-text("Contents")'); } },
};
const SHOTS: [string, number, string][] = [
  ['product', 1440, 'light'], ['product', 1440, 'dark'], ['product', 402, 'light'], ['product', 402, 'dark'], ['menu', 402, 'light'], ['menu', 402, 'dark'],
  ['list', 1440, 'light'], ['list', 1440, 'dark'], ['list', 402, 'light'], ['list', 402, 'dark'], ['reader', 1440, 'light'], ['reader', 1440, 'dark'], ['reader', 402, 'light'], ['reader', 402, 'dark'],
  ['rule', 1440, 'dark'], ['rule', 402, 'light'], ['contents', 402, 'light'], ['contents', 402, 'dark'],
];
async function shot(side: string, [frame, width, mode]: [string, number, string]) {
  const s = await open(side, width, mode, FRAMES[frame].search ?? '');
  try {
    await FRAMES[frame].go?.(s);
    if (!s.phone) await s.p.mouse.move(2, 2);
    await pause(500);
    await s.p.screenshot({ path: `${out}/${frame}-${width}-${mode}-${side}.png`, animations: 'disabled', caret: 'hide' });
  } finally { await s.close(); }
}

// every address the board writes or has written; none has a #hash
const idea = state.ideas.find((i: Any) => i.state === 'active').id;
const LINKS: [string, string][] = [['', 'project'], ['&tab=project', 'project'], ['&tab=work', 'project'], ['&tab=done', 'project'], [`&idea=${idea}`, 'project'],
  [`&project=ideas&open=${state.queue.look[0].id}`, 'project'], [`&project=ideas&open=${state.queue.decide[0].id}`, 'idea'], ['&project=ideas&open=eng1', 'project'],
  ['&tab=idea', 'idea'], [`&tab=idea&idea=${idea}`, 'idea'], ['&tab=market', 'project'], ['&tab=metrics', 'metrics'], ['&tab=metrics&metrics=month', 'metrics']];
const drawn = (p: Any) => p.evaluate(() => { const v = document.querySelector<HTMLElement>('[data-shape]')!.dataset.view!, chat = document.querySelector<HTMLElement>('section[data-pane="chat"]')?.dataset.idea, d = [...document.querySelectorAll('[role="dialog"]')].find(e => e.checkVisibility({ visibilityProperty: true, opacityProperty: true }));
  return [v, v === 'idea' ? chat ?? 'new' : '', d ? (d.getAttribute('aria-label') ?? d.querySelector('h2')?.textContent ?? 'dialog') : ''].filter(Boolean).join(' · '); });
const fits = async (p: Any, what: string) => { const [a, b] = await p.evaluate(() => [document.documentElement.scrollWidth, innerWidth]); assert.ok(a <= b, `${what}: nothing runs off the side (${a} of ${b})`); };
const marked = (p: Any) => p.evaluate(() => document.querySelector('[data-doc-reader] [data-outline] [aria-current]')?.textContent);
const focused = (p: Any) => p.evaluate(() => (document.activeElement as HTMLElement).innerText?.trim());

const checks: Record<string, () => Promise<unknown>> = {
  async 'the reader at each width'() {
    for (const width of [402, 360, 820, 1024, 1180, 1440, 1920]) {
      const s = await open('after', width, 'light', KNOWLEDGE), { p } = s;
      try {
        await fits(p, `the list at ${width}`);
        await read(s);
        const m = await p.evaluate(() => { const w = (q: string) => { const r = document.querySelector(q)?.getBoundingClientRect(); return r && Math.round(r.width); };
          const li = document.querySelector('[data-doc-rule] p')!, st = getComputedStyle(li); return { text: w('.rm-doc-text'), aside: w('aside.rm-doc-contents'), tabs: !!document.querySelector('[data-doc-tabs]'), off: Math.round(document.querySelector('.rm-doc-text')!.getBoundingClientRect().left - document.querySelector('.rm-doc h2')!.getBoundingClientRect().left), size: st.fontSize, line: st.lineHeight }; });
        console.log(`reader ${width}: ${JSON.stringify(m)}`);
        assert.equal(!!m.aside, width >= 1180); assert.equal(m.tabs, width < 1180); if (width > 500) assert.equal(m.off, 0, 'the text starts under its title'); assert.ok(m.text! <= 672 && m.text! >= 320);
        await fits(p, `the reader at ${width}`);
      } finally { await s.close(); }
    }
  },
  async 'a computer: Knowledge is as tall as Ideas, and the page behind it scrolls no more'() {
    const tall: number[][] = [];
    for (const tab of ['idea', 'knowledge']) { const s = await open('after', 1440, 'light', '&tab=' + tab); tall.push(await s.p.evaluate(() => [document.documentElement.scrollHeight - innerHeight, Math.round(document.querySelector('.rm-pane')!.getBoundingClientRect().bottom)])); await s.close(); }
    console.log('page past the window, panes end at: Ideas', tall[0].join(', '), '· Knowledge', tall[1].join(', '));
    assert.deepEqual(tall[1], tall[0]);
  },
  async 'a computer: a jump glides, marks and takes the focus; scrolling moves the mark'() {
    const s = await open('after', 1440, 'light', KNOWLEDGE, { still: false }), { p } = s;
    try {
      await read(s);
      assert.equal(await focused(p), 'Light and mirrors'); assert.equal(await marked(p), 'The beam');
      const place = () => p.evaluate(() => Math.round(document.querySelector('.rm-doc-page')!.scrollTop));
      await p.locator('[data-outline] button', { hasText: 'Lamps' }).click();
      await pause(80); const half = await place(); await pause(1000); const end = await place();
      console.log(`jump to Lamps: ${half} px after 80 ms, ${end} at rest`);
      assert.ok(half < end, 'it glides'); assert.equal(await marked(p), 'Lamps'); assert.equal(await focused(p), 'Lamps');
      await p.locator('[data-outline] button', { hasText: 'Open questions' }).click(); await pause(1000);
      assert.equal(await marked(p), 'Open questions');
      await p.mouse.move(700, 500); await p.mouse.wheel(0, -5000); await pause(400); assert.equal(await marked(p), 'The beam');
      await p.mouse.wheel(0, 5000); await pause(400); assert.equal(await marked(p), 'Open questions', 'the end marks the last');
      const was = await place();
      await s.press(top('Product')); await s.press(top('Knowledge')); await p.locator('[data-doc-reader]').waitFor(); await pause(300);
      assert.ok(Math.abs(await place() - was) <= 2, `Product and back keeps the place (${was}, ${await place()})`);
      await p.locator('[data-outline] button').first().focus(); await p.keyboard.press('Escape'); await p.locator('[data-doc-reader]').waitFor({ state: 'detached' });
      assert.ok(await p.evaluate(q => document.activeElement === document.querySelector(q), row(DOC)), 'closing gives the focus back');
    } finally { await s.close(); }
  },
  async 'the top: quiet tabs, one lit, the arrows move it; crossing the phone width leaves the reader open and the focus alone'() {
    const s = await open('after', 1440, 'light', KNOWLEDGE, { still: false }), { p } = s;
    try {
      const m: { name: string; fill: string; line: string; size: string; x: number; w: number; h: number }[] = await p.evaluate(() => [...document.querySelectorAll('[data-top-tabs] [role="tab"]')].map(e => { const st = getComputedStyle(e), b = e.getBoundingClientRect(); return { name: e.textContent, fill: st.backgroundColor, line: st.borderBottomColor, size: st.fontSize, x: Math.round(b.left), w: Math.round(b.width), h: Math.round(b.height) }; }));
      console.log('top:', JSON.stringify(m));
      assert.deepEqual(m.map(t => t.name), ['Product', 'Knowledge', 'Metrics']);
      assert.ok(m.every(t => t.fill === 'rgba(0, 0, 0, 0)'), 'no fill');
      assert.deepEqual(m.map(t => t.line !== 'rgba(0, 0, 0, 0)'), [false, true, false], 'the lit one has the line');
      await read(s);
      assert.equal(await focused(p), 'Light and mirrors', 'a press gives the title the focus');
      await p.evaluate(() => { (document.activeElement as HTMLElement).blur(); document.querySelector<HTMLElement>('[data-doc-reader]')!.dataset.same = ''; });
      for (const width of [402, 1440]) {
        await p.setViewportSize({ width, height: 900 });
        await p.waitForFunction((phone: boolean) => !!document.querySelector('[data-doc-reader]')?.hasAttribute('data-phone') === phone, width < 500);
        const r = await p.evaluate(() => { const e = document.querySelector('[data-doc-reader]')!; return { opacity: getComputedStyle(e).opacity, title: document.activeElement === e.querySelector('h2'), same: e.hasAttribute('data-same') }; });
        console.log('resized to', width, JSON.stringify(r));
        assert.deepEqual(r, { opacity: '1', title: false, same: true }, `at ${width} it's the same reader, with no fade, and takes no focus`);
      }
      await p.locator(top('Knowledge')).focus(); await p.keyboard.press('ArrowRight'); await pause(1100);
      assert.equal(await p.evaluate(() => document.querySelector<HTMLElement>('[data-shape]')!.dataset.view), 'metrics');
      assert.equal(await focused(p), 'Metrics');
    } finally { await s.close(); }
  },
  async 'the phone: the head stays, Contents goes to a section, the page keeps its place'() {
    const s = await open('after', 402, 'light', KNOWLEDGE, { still: false }), { p } = s;
    try {
      await read(s);
      assert.equal(await p.evaluate(() => scrollY), 0);
      assert.equal(await p.evaluate(() => getComputedStyle(document.querySelector('[data-doc-rule] p')!).userSelect), 'text', 'a rule can be selected and copied');
      await s.press('[data-doc-tabs] [role="tab"]:has-text("Contents")');
      await p.locator('[data-outline] button', { hasText: 'Lamps' }).tap(); await pause(700);
      const m = await p.evaluate(() => { const b = (q: string) => document.querySelector(q)!.getBoundingClientRect(); return { y: scrollY, head: [Math.round(b('.rm-doc-head').top), Math.round(b('.rm-doc-head').bottom)], bar: Math.round(b('header').bottom), h: Math.round([...document.querySelectorAll('[data-doc-section]')].find(e => e.textContent === 'Lamps')!.getBoundingClientRect().top) }; });
      console.log('phone, Contents to Lamps:', JSON.stringify(m));
      assert.ok(m.y > 200); assert.ok(Math.abs(m.head[0] - m.bar) <= 1, 'the head sits under the bar'); assert.ok(m.h >= m.head[1] && m.h <= m.head[1] + 24, 'the section shows under the head');
      await s.press('[data-menu-button]'); await s.press('[data-menu-row="board"]'); await s.press('[data-menu-button]'); await s.press('[data-menu-row="knowledge"]');
      await p.locator('[data-doc-reader]').waitFor(); await pause(300);
      assert.ok(Math.abs(await p.evaluate(() => scrollY) - m.y) <= 2, 'Product and back keeps the place');
      for (const q of ['[data-doc-back]', '[data-doc-tabs] [role="tab"]']) {
        const hit = await p.evaluate(q => { const e = document.querySelector(q)!, b = e.getBoundingClientRect(), x = b.left + b.width / 2, y = b.top + b.height / 2; let n = 0; for (let d = -30; d <= 30; d++) if (e.contains(document.elementFromPoint(x, y + d))) n++; return n; }, q);
        console.log('phone', q, 'takes a tap over', hit, 'px'); assert.ok(hit >= 43, q);
      }
      await s.press('[data-doc-back]'); assert.equal(await p.locator('[data-doc-row]').count(), documents.length);
    } finally { await s.close(); }
  },
  async 'a round trip on the real board server'() {
    const dir = path.join(tmp, 'live'), repo = path.join(dir, 'proj'), data = (rel: string) => path.join(repo, '.ringmaster', rel);
    const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === 'string' ? v : JSON.stringify(v)); };
    const now = new Date().toISOString();
    put(data('config.json'), { name: 'proj' }); put(data('decisions.json'), { decide: [], look: [], run: [] });
    put(data('team-status.json'), { updated: now, people: [{ who: 'PM', now: 'Reading reports', since: now, next: [] }], done: [] });
    for (const f of ['todo', 'next', 'taken', 'questions']) put(data(f + '.json'), []);
    put(path.join(dir, 'machine.json'), { designer: 'Sam', projects: [repo] });
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('RINGMASTER_') && k !== 'INVOCATION_ID'));
    const srv = spawn(process.execPath, [path.join(root, 'core/board/server.mjs')], { env: { ...env, RINGMASTER_CONFIG: dir + '/machine.json', RINGMASTER_HARNESS: dir + '/h', RINGMASTER_STATE: dir + '/state', RINGMASTER_STATE_ROOT: dir + '/state', RINGMASTER_BOARD_PORT: '0', RINGMASTER_BOARD_DIST: path.join(root, 'board/dist'), RINGMASTER_NOTIFY: 'off', RINGMASTER_USAGE_DIR: dir + '/usage' }, stdio: ['ignore', 'pipe', 'inherit'] });
    stops.unshift(() => srv.kill());
    const url = await new Promise<string>((res, rej) => { let said = ''; srv.stdout.on('data', d => { said += d; const port = /localhost:(\d+)/.exec(said)?.[1]; if (port) res(`http://localhost:${port}`); }); srv.once('exit', () => rej(new Error('server exited: ' + said))); });
    for (const width of [1440, 402]) {
      fs.rmSync(data('knowledge'), { recursive: true, force: true });
      const s = await open('live', width, 'light', '', { url, real: true }), { p } = s;
      try {
        if (s.phone) { await s.press('[data-menu-button]'); await s.press('[data-menu-row="knowledge"]'); } else await s.press(top('Knowledge'));
        await p.locator('[data-knowledge="empty"]').waitFor();
        fs.cpSync(DOCS, data('knowledge/documents'), { recursive: true });
        await p.goto(`${url}/?tab=knowledge`, { waitUntil: 'load' }); await p.locator('#rm-startup').waitFor({ state: 'detached' }); await p.locator('[data-doc-row]').first().waitFor();
        const rows = await p.locator('[data-doc-row]').evaluateAll((l: HTMLElement[]) => l.map(e => e.innerText.replace(/\s+/g, ' ')));
        await read(s);
        const line = (await p.locator(`[data-doc-rule="${CODE_RULE}"]`).innerText()).replace(/\s+/g, ' ');
        console.log('live', width, JSON.stringify(rows), '·', line);
        assert.equal(rows.length, 4); assert.match(line, /From the code, not decided by you$/);
      } finally { await s.close(); }
    }
  },
};

/** An old link opens the same screen, idea and dialog on both builds. */
async function link(width: number, search: string, to: string) {
  const got = await Promise.all(Object.keys(urls).map(async side => { const s = await open(side, width, 'light', search); try { return await drawn(s.p); } finally { await s.close(); } }));
  console.log(`     → ${[...new Set(got)].join('  BUT  ')}`);
  assert.equal(got.at(-1)!.split(' ')[0], to);
  assert.equal(new Set(got).size, 1, `it opens what it did: ${got.join(' | ')}`);
}

let failed = 0;
const run = async (name: string, fn: () => Promise<unknown>) => { const t = Date.now(); try { await fn(); console.log(`ok   ${name} (${((Date.now() - t) / 1000).toFixed(1)} s)`); } catch (e) { failed++; console.log(`FAIL ${name}: ${(e as Error).message}`); } };
try {
  const { chromium } = createRequire(path.join(root, 'board/package.json'))('playwright-core');
  const builds: Record<string, Promise<string>> = {};
  if (base) { const dir = path.join(tmp, 'base'); fs.mkdirSync(dir); execFileSync('sh', ['-c', `git archive "$1" | tar -x -C "$2"`, 'sh', base, dir], { cwd: root }); builds.before = build(dir); }
  builds.after = build(root);
  await Promise.all(Object.entries(builds).map(async ([side, dist]) => { urls[side] = await serve(await dist, side); }));
  if (urls.before) { const { before, after } = urls; delete urls.before; delete urls.after; Object.assign(urls, { before, after }); }
  browser = await chromium.launch({ executablePath: [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p)) });
  stops.unshift(() => browser.close());
  const jobs: [string, () => Promise<unknown>][] = only ? [] : [...Object.entries(checks),
    ...[1440, 402].flatMap(width => LINKS.map(([search, to]): [string, () => Promise<unknown>] => [`link ${width} ?${search.slice(1) || '(none)'}`, () => link(width, search, to)]))];
  if (!check) for (const side of Object.keys(urls)) for (const s of SHOTS) {
    if ((side === 'before' && FRAMES[s[0]].before === false) || (only && !only.some(o => s.join('-').startsWith(o)))) continue;
    jobs.push([`${s.join('-')}-${side}`, () => shot(side, s)]);
  }
  await Promise.all(Array.from({ length: 8 }, async () => { for (let j; (j = jobs.shift());) await run(...j); }));
} finally { for (const stop of stops) await stop(); }
if (failed) { console.log(`${failed} failed`); process.exitCode = 1; }
