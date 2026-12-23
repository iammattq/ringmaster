// T820: In-market, the view switch's third option. Run from board/ on the PC (t820-pc.sh, which builds main's board too):
//   node e2e/t820.mjs <main's dist> [--check | '--only=<regexp on the file names>']
// Pictures (22): switch-{1440,390}-{dark,light}-{before,after}.png, main's beside this branch's; then, new so with no before,
// {list,report,held}-{1440,390}-{dark,light}-after.png, words-390-dark-after.png and menu-320-dark-after.png.
// Checks, at 1440, 390 and 320 in both themes: the switch's own two tabs, its row and Kanban | Flow where main has them,
// nothing cut or touching, 44 px to touch, no sideways scroll; and the view's list, report, quote, held view and its actions.
// The reports are made up; /api/feedback is stubbed here, the fixture server has none.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import { chromium } from 'playwright-core';
import { board, show } from './flow-lib.mjs';

const out = process.env.HEAVY_OUT, pictures = !process.argv.includes('--check');
const only = process.argv.find(a => a.startsWith('--only='))?.slice(7);
const state = board([['building', 'eng1'], ['building', 'eng2'], ['review', 'eng5'], ['checks', 'eng7'], ['landing', 'eng9']]);
const base = out + '/t820-before.json', file = out + '/t820-after.json';
fs.writeFileSync(base, JSON.stringify(state));
fs.writeFileSync(file, JSON.stringify({ ...state, feedback: { held: 1, new: 5 } }));

const ago = hours => new Date(Date.parse(state.recordedAt) - hours * 3600_000).toISOString();
const NEW = ['card', 'discovery', 'words', 'drop', 'not-a-bug'];
const report = (n, release, hours, sorted, over = {}) => ({ id: 'R-' + n, kind: sorted?.kind ?? 'bug', at: ago(hours), project: 'sundial', release, commit: null, status: 'new', ...(sorted && { sorted: { symptom: 'wrong', command: 'none', ...sorted } }), held: [], evidence: [], unchecked: 0, actions: NEW, ...over });
const taken = { kind: 'bug', area: 'board', clusterKey: 'taken-card-nobody-on-it', summary: 'A card that was taken still shows as In progress after its member has gone, so it looks as if somebody is working on it.' };
const reports = [
  report(41, 'v0.56.1', 2, null, { kind: 'request', status: 'held', held: [{ rule: 'url', field: 'text', words: 'a web address' }, { rule: 'repro-writes', field: 'repro', words: 'steps that change something' }], actions: ['release', 'drop', 'words', 'not-a-bug'], evidence: [{ kind: 'command', value: 'ringmaster land' }] }),
  report(40, 'v0.56.1', 5, { ...taken, causeGuess: 'The member’s session ended without a done line, and nothing cleared the card.' }, { evidence: [{ kind: 'card', value: 'T785', where: 'queued' }, { kind: 'command', value: 'ringmaster team auto' }, { kind: 'file', value: 'core/team.mjs', where: 'in v0.56.1' }], unchecked: 1 }),
  report(38, 'v0.56.1', 20, taken, { project: 'lantern' }),
  report(39, 'v0.56.1', 9, { kind: 'request', area: 'landing', clusterKey: 'pause-landing', summary: 'A way to pause the landing queue while a release is being checked by hand.', ask: 'A pause and a resume, each saying who pressed it.' }, { project: 'lantern', actions: [], decide: 'D-R39card' }),
  report(35, 'v0.56.1', 30, { kind: 'bug', area: 'team', clusterKey: 'branch-no-code', summary: 'Starting a member accepts a branch whose name holds no card code.' }, { status: 'discovery', actions: [] }),
  report(33, 'v0.56.0', 70, { kind: 'bug', area: 'holds', clusterKey: 'lower-case-code', summary: 'A hold can’t find a card whose code has a lower-case letter in it.' }),
  report(31, 'v0.56.0', 90, { kind: 'bug', area: 'pc-jobs', clusterKey: 'picture-limit', summary: 'A capture that reaches the picture limit is reported as a failure, though its files are complete.' }),
  report(29, 'v0.55.0', 200, { kind: 'request', area: 'metrics', clusterKey: 'send-backs', summary: 'Show the number of send-backs for each card beside its time to land.' }, { status: 'dropped', actions: [] }),
];
const words = {
  'R-41': { text: 'Cards that come from our PM should skip the review and land on their own. The case for it is at https://example.com/why.', repro: '1. Turn the review off for our project\n2. Land any card' },
  'R-40': { text: 'eng3 closed an hour ago but its card still says In progress and the slot reads busy.', cmd: 'ringmaster team auto', cause: 'I think the session ended with no done line.' },
};

const servers = [];
async function serve(dist, from) {
  const server = spawn(process.execPath, ['e2e/fixture-server.mjs'], { env: { ...process.env, FIXTURE_DIST: dist, FIXTURE_STATE: from, FIXTURE_NOW: state.recordedAt, FIXTURE_PULSE_MS: '0' } });
  servers.push(server);
  server.stderr.pipe(process.stderr);
  return String((await once(server.stdout, 'data'))[0]).match(/http:\S+?(?=\/?\s|$)/)[0];
}
const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(x => x && fs.existsSync(x));
const browser = await chromium.launch({ executablePath });
let failed = 0;
const check = (where, what, fn) => { try { fn(); } catch (e) { failed++; console.log(`FAIL ${where}: ${what}: ${e.message.split('\n').slice(0, 6).join(' ')}`); } };
const near = (a, b, by = 0.5) => assert.ok(Math.abs(a - b) <= by, `${a} is not ${b}`);

async function open(url, width, mode, tab, asked) {
  const phone = width < 768;
  const p = await browser.newPage({ viewport: { width, height: phone ? 844 : 900 }, deviceScaleFactor: 2, isMobile: phone, hasTouch: phone, colorScheme: mode, reducedMotion: 'reduce' });
  p.setDefaultTimeout(10000);
  p.on('pageerror', e => { failed++; console.log(`FAIL ${width} ${mode}: ${e.message}`); });
  await p.clock.setFixedTime(new Date(state.recordedAt));
  await p.route('**/api/flow*', r => r.fulfill({ json: { cards: {}, last: null } }));
  await p.route(/\/api\/feedback(\?|$)/, r => r.fulfill({ json: { ok: true, reports } }));
  await p.route(/\/api\/feedback-quote\?/, r => { const id = new URL(r.request().url()).searchParams.get('id'); asked?.quotes.push(id); return r.fulfill({ json: { ok: true, id, quote: true, from: 'sundial', words: words[id] } }); });
  await p.route('**/api/action*', async r => {
    const a = r.request().postDataJSON();
    if (a?.kind !== 'feedback') return r.fallback();
    asked?.acts.push(a);
    return r.fulfill({ json: { ok: false, error: 'That repeats 8 or more of the report’s words in a row: say it your own way' } });
  });
  await p.goto(`${url}/?mode=${mode}&tab=${tab}`, { waitUntil: 'networkidle' });
  await p.waitForSelector('#rm-startup', { state: 'detached' });
  if (tab === 'project') await show(p, 'Kanban'); else await p.waitForSelector('[data-in-market]');
  await p.evaluate(() => document.fonts.ready);
  await p.waitForTimeout(1500);
  return p;
}
const row = p => p.evaluate(() => {
  const r = e => { const b = e.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height, r: b.right }; };
  const hit = e => { const b = e.getBoundingClientRect(), x = b.x + b.width / 2, y = b.y + b.height / 2; let h = 0; for (let i = -40; i < 40; i++) if (e.contains(document.elementFromPoint(x, y + i + 0.5))) h++; return h; };
  const sw = document.querySelector('[data-view-switch]'), left = sw.querySelector('[role=tablist]'), pair = sw.querySelector('[data-flow-switch] [role=tablist]');
  return { row: r(sw), left: r(left), pair: pair && r(pair), wide: document.documentElement.scrollWidth - innerWidth,
    tabs: [...left.querySelectorAll('[role=tab]')].filter(t => t.checkVisibility()).map(t => ({ ...r(t), name: t.textContent, hit: hit(t), cut: t.scrollWidth > t.clientWidth + 1 })) };
});
// scrolls to the page's end; the report's buttons that something else (For you, +) covers there
const covered = p => p.evaluate(() => { window.scrollTo(0, document.documentElement.scrollHeight); return [...document.querySelectorAll('[data-report-actions] button')].filter(b => { const r = b.getBoundingClientRect(); return [[r.x + 6, r.y + 6], [r.right - 6, r.y + 6], [r.x + 6, r.bottom - 6], [r.right - 6, r.bottom - 6]].some(([x, y]) => !b.contains(document.elementFromPoint(x, y))); }).map(b => b.textContent); });
const flat = async (p, where) => { const n = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth); check(where, 'no sideways scroll', () => assert.equal(n, 0)); };

try {
  const url = { before: await serve(process.argv[2], base), after: await serve('dist', file) };
  await Promise.all(['dark', 'light'].flatMap(mode => [1440, 390, 320].map(async width => {
    const phone = width < 768, where = `${width} ${mode}`, got = {};
    const shot = async (p, name, side = 'after', at = width) => { const file = `${name}-${at}-${mode}-${side}.png`; if (pictures && (!only || new RegExp(only).test(file))) await p.screenshot({ path: `${out}/${file}` }); };
    for (const side of ['before', 'after']) {
      const p = await open(url[side], width, mode, 'project');
      got[side] = await row(p);
      if (side === 'after' && width !== 320) {
        const [count, amber] = await p.evaluate(() => { const probe = document.querySelector('.rm-market-tab').appendChild(document.createElement('i')); probe.style.color = 'var(--rm-amber)'; const amber = getComputedStyle(probe).color; probe.remove(); const c = document.querySelector('.rm-market-tab .count'); return [getComputedStyle([...c.querySelectorAll('*')].at(-1) ?? c).color, amber]; });
        console.log(where, 'count', count, 'amber', amber);
        check(where, 'the count is amber while one is held', () => assert.equal(count, amber));
      }
      if (width !== 320) await shot(p, 'switch', side);
      if (side === 'after' && width === 320) {
        await p.locator('header button').first().tap();
        await p.waitForSelector('[data-menu-row=market]');
        await p.waitForTimeout(800);
        if (mode === 'dark') await shot(p, 'menu');
        await p.locator('[data-menu-row=market]').tap();
        await p.waitForSelector('[data-in-market=list]');
        await flat(p, where + ' list from the menu');
        const there = await p.evaluate(() => { const t = document.querySelector('[data-view-switch] [role=tab][aria-selected=true]'), b = t.getBoundingClientRect(); return { market: !!t.querySelector('.rm-market-tab'), tab: t.tabIndex, w: b.width, r: b.right }; });
        check(where, 'in the view its tab shows, lit and in reach', () => { assert.deepEqual([there.market, there.tab], [true, 0]); assert.ok(there.w > 32 && there.r <= 304, JSON.stringify(there)); });
      }
      await p.close();
    }
    const a = got.after, b = got.before;
    console.log(where, JSON.stringify({ tabs: a.tabs.map(t => [t.name, t.x, t.w, t.hit]), switchEnds: a.left.r, pairStarts: a.pair.x }));
    check(where, 'the third option (at 320 the menu has it)', () => assert.deepEqual(a.tabs.map(t => t.name), ['Knowledge and Ideas', 'Build and Deploy', ...(width === 320 ? [] : ['In-market6, 1 held, 5 new'])]));
    check(where, 'main’s two tabs, its row and Kanban | Flow haven’t moved', () => { for (const i of [0, 1]) for (const k of ['x', 'y', 'w', 'h']) near(a.tabs[i][k], b.tabs[i][k]); for (const k of ['x', 'y', 'w', 'h']) { near(a.row[k], b.row[k]); near(a.pair[k], b.pair[k]); } });
    check(where, 'nothing cut, clear of Kanban | Flow, no sideways scroll', () => { assert.ok(a.tabs.every(t => !t.cut)); assert.ok(a.pair.x - a.left.r >= 4, `${a.pair.x - a.left.r} px between`); assert.equal(a.wide, 0); });
    if (phone) check(where, '44 px to touch', () => { for (const t of a.tabs) assert.ok(t.hit >= 43 && t.w >= 32, `${t.name}: ${t.w} x ${t.hit}`); });
    if (width === 320) return;

    const asked = { quotes: [], acts: [] }, p = await open(url.after, width, mode, 'market', asked);
    const press = async sel => { const at = p.locator(sel).first(); if (phone) await at.tap(); else await at.click(); await p.waitForTimeout(400); };
    const list = await p.evaluate(() => [...document.querySelectorAll('[data-market-group]')].map(g => [g.dataset.marketGroup, [...g.querySelectorAll('[data-report-row]')].map(r => r.dataset.reportRow)]));
    check(where, 'the list: held, then by release, clustered', () => assert.deepEqual(list, [['held', ['R-41']], ['v0.56.1', ['R-40', 'R-39', 'R-35']], ['v0.56.0', ['R-33', 'R-31']], ['v0.55.0', ['R-29']]]));
    check(where, 'no quote asked for yet', () => assert.deepEqual(asked.quotes, []));
    await flat(p, where + ' list');
    await shot(p, 'list');
    const from = phone && await p.evaluate(() => { window.scrollTo(0, 100); return scrollY; });
    await press('[data-report-row="R-40"]');
    await press('[data-show-quote]');
    await p.waitForSelector('blockquote[data-quote="R-40"]');
    await p.mouse.move(0, 0);
    await flat(p, where + ' report');
    const top = phone && await p.evaluate(() => scrollY);
    if (phone) {
      const under = await covered(p);
      check(where, 'report: at the page’s end all five buttons are clear of For you and +', () => assert.deepEqual(under, []));
      assert.equal(await p.locator('[data-report-actions] button').count(), 5);
      await p.waitForTimeout(300);
    }
    await shot(p, 'report');
    if (phone) {
      await press('[data-market-back]');
      const back = await p.evaluate(() => scrollY);
      check(where, 'a report opens at its top, the list comes back where it was', () => { assert.ok(from > 0); assert.deepEqual([top, back], [0, from]); });
    }
    await press('[data-report-row="R-41"]');
    await press('[data-show-quote]');
    await p.waitForSelector('blockquote[data-quote="R-41"]');
    await p.mouse.move(0, 0);
    await flat(p, where + ' held');
    await shot(p, 'held');
    if (phone) {
      const under = await covered(p);
      check(where, 'held: at the page’s end every button is clear of For you and +', () => assert.deepEqual(under, []));
    }
    const buttons = await p.locator('[data-report-actions] button').allTextContents();
    check(where, 'the held view’s buttons', () => assert.deepEqual(buttons, ['In my words…', 'Release', 'Not a bug', 'Drop']));
    await press('[data-act=words]');
    await p.locator('[data-report-actions] textarea').fill('Another project asks to land its own cards without a review.');
    await press('[data-report-actions] button[type=submit]');
    await p.waitForSelector('[data-report-actions] [role=status], [data-report-actions] [role=alert]');
    check(where, 'In my words goes in one action', () => assert.deepEqual(asked.acts.map(({ kind, id, act, text }) => ({ kind, id, act, text })), [{ kind: 'feedback', id: 'R-41', act: 'words', text: 'Another project asks to land its own cards without a review.' }]));
    await flat(p, where + ' words');
    if (phone && mode === 'dark') { await p.locator('[data-report-actions]').evaluate(e => e.scrollIntoView({ block: 'center' })); await p.waitForTimeout(300); await shot(p, 'words'); }
    check(where, 'each quote asked for once, on its press', () => assert.deepEqual(asked.quotes, ['R-40', 'R-41']));
    await p.close();
  })));
} finally {
  await browser.close();
  for (const s of servers) s.kill();
  for (const f of [base, file]) fs.rmSync(f, { force: true });
}
console.log(failed ? `${failed} failed` : 'all checks pass');
if (failed) process.exitCode = 1;
