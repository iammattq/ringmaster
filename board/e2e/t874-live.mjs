#!/usr/bin/env node
// T874's live check, on the real board server (core/board/server.mjs) over a scratch project with the fixture's documents:
// a task, a question and an idea sent from a rule, on disk with the rule's words; listed under their section after a
// reload; and the way back to the rule from the card, the answer and the idea's chat. The answers are a stand-in's
// (RINGMASTER_CLAUDE), so no Claude runs.
//   node board/e2e/t874-live.mjs <this tree's built board/dist>   (board/e2e/t874-pc.sh live)
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const dist = path.resolve(process.argv[2] ?? 'board/dist'), root = path.resolve(new URL('../..', import.meta.url).pathname), out = process.env.HEAVY_OUT ?? '/tmp';
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't874-live-')), repo = path.join(dir, 'proj'), data = rel => path.join(repo, '.ringmaster', rel);
const put = (f, v, mode) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === 'string' ? v : JSON.stringify(v, null, 2), { mode }); };
const read = f => JSON.parse(fs.readFileSync(data(f), 'utf8')), now = new Date().toISOString();
const ANSWER = 'The bolt marks it.', DOC = 'light-and-mirrors';
put(data('config.json'), { name: 'proj' });
put(data('decisions.json'), { decide: [], look: [], run: [] });
put(data('team-status.json'), { updated: now, people: [{ who: 'PM', now: 'Reading reports', since: now, next: [] }], done: [] });
for (const f of ['taken.json', 'next.json', 'todo.json', 'questions.json']) put(data(f), []);
put(data('ids.json'), { last: { T: 60, Q: 400, F: 0, D: 0 }, queued: {}, done: {} });
fs.cpSync(path.join(root, 'board/e2e/fixture/knowledge'), data('knowledge/documents'), { recursive: true });
put(path.join(dir, 'machine.json'), { designer: 'Sam', projects: [repo], previewsDir: path.join(dir, 'previews') });
put(path.join(dir, 'claude'), `#!/usr/bin/env node
process.stdin.resume(); setTimeout(() => { console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: ${JSON.stringify(ANSWER)}, session_id: 's1', total_cost_usd: 0 })); process.exit(0); }, 700);
`, 0o755);
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('RINGMASTER_') && k !== 'INVOCATION_ID'));
const srv = spawn('node', [path.join(root, 'core/board/server.mjs')], { env: { ...env, RINGMASTER_CONFIG: dir + '/machine.json', RINGMASTER_HARNESS: dir + '/h', RINGMASTER_STATE: dir + '/state', RINGMASTER_STATE_ROOT: dir + '/state', RINGMASTER_BOARD_PORT: '0', RINGMASTER_BOARD_DIST: dist, RINGMASTER_NOTIFY: 'off', RINGMASTER_CLAUDE: dir + '/claude', RINGMASTER_USAGE_DIR: dir + '/usage' }, stdio: ['ignore', 'pipe', 'inherit'] });
const base = await new Promise((res, rej) => { let said = ''; srv.stdout.on('data', d => { said += d; const port = /localhost:(\d+)/.exec(said)?.[1]; if (port) res(`http://localhost:${port}/`); }); srv.once('exit', () => rej(new Error('server exited: ' + said))); });
const b = await chromium.launch({ executablePath: exe, headless: true });
const until = async (what, f, ms = 10000) => { for (const end = Date.now() + ms; ;) { let v; try { v = await f(); } catch {} if (v) return v; if (Date.now() > end) throw new Error('never: ' + what); await new Promise(r => setTimeout(r, 150)); } };
const failed = [];
const step = async (name, f) => { try { await f(); console.log('ok  ', name); } catch (e) { failed.push(name); console.error('FAIL', name, '·', e.message.split('\n').slice(0, 6).join(' | ')); } };
async function open(width, search = `?tab=knowledge&doc=${DOC}`) {
  const phone = width === 390, ctx = await b.newContext({ viewport: { width, height: phone ? 844 : 900 }, deviceScaleFactor: 2, colorScheme: 'light', isMobile: phone, hasTouch: phone }), p = await ctx.newPage();
  p.setDefaultTimeout(10000);
  p.on('pageerror', e => { console.error(e); process.exitCode = 1; });
  await p.goto(new URL(search, base).href, { waitUntil: 'load' });
  await p.locator('#rm-startup').waitFor({ state: 'detached' });
  await p.waitForTimeout(1000);
  const press = async l => { await (phone ? l.tap() : l.click()); await p.waitForTimeout(700); };
  /** a rule picked: its first words dragged over, or on the phone the rule tapped */
  const pick = async rule => {
    const spot = () => p.evaluate(rule => {
      const li = document.querySelector(`[data-doc-rule="${rule}"]`), n = document.createTreeWalker(li, NodeFilter.SHOW_TEXT).nextNode(), r = document.createRange();
      li.scrollIntoView({ block: 'center' });
      const box = i => { r.setStart(n, i); r.setEnd(n, i + 1); return r.getBoundingClientRect(); }, a = box(0), z = box(20);
      return { x1: a.left + 1, y1: a.top + a.height / 2, x2: z.right - 1, y2: z.top + z.height / 2 };
    }, rule);
    await spot(); await p.waitForTimeout(400);
    const s = await spot();
    if (phone) await p.touchscreen.tap(s.x1 + 30, s.y1);
    else { await p.mouse.move(s.x1, s.y1); await p.mouse.down(); await p.mouse.move(s.x2, s.y2, { steps: 6 }); await p.mouse.up(); }
    await p.waitForTimeout(500);
  };
  const offer = name => (phone ? p.locator('.rm-doc-foot button', { hasText: new RegExp(`^${name}$`) }) : p.locator('[role=menuitem]', { hasText: new RegExp(`^${name}$`) }));
  const field = p.locator('[data-rule-box] textarea');
  const send = async (kind, rule, text) => { await pick(rule); await press(offer(kind)); assert.ok(await field.evaluate(e => e === document.activeElement), 'the box has the focus'); await field.fill(text); await p.keyboard.press('Enter'); await field.waitFor({ state: 'detached' }); };
  const sent = text => p.locator('[data-sent]', { hasText: text });
  /** the reader is at `rule`: tinted, with the focus, and still in sight once everything has settled */
  const atRule = async (rule, what) => {
    await until(`${what}: the focus on ${rule}`, () => p.evaluate(rule => document.activeElement?.dataset.docRule === rule, rule));
    await p.waitForTimeout(900);
    const at = await p.evaluate(rule => { const li = document.querySelector(`[data-doc-rule="${rule}"]`), r = li.getBoundingClientRect(), head = document.querySelector('.rm-doc-head').getBoundingClientRect(); return { top: Math.round(r.top - head.bottom), bottom: Math.round(innerHeight - r.bottom), tint: CSS.highlights.get('rm-rule')?.size, focus: document.activeElement?.dataset.docRule, over: !li.contains(document.elementFromPoint(r.left + 20, r.top + 12)) }; }, rule);
    console.log(what, JSON.stringify(at));
    assert.ok(at.top >= 0 && at.bottom >= 0, 'in sight'); assert.equal(at.tint, 1, 'tinted'); assert.equal(at.focus, rule); assert.equal(at.over, false, 'nothing over it');
  };
  const contents = async () => { if (phone) await press(p.locator('[data-doc-tabs] [role=tab]', { hasText: 'Contents' })); };
  return { p, phone, press, pick, offer, field, send, sent, atRule, contents, snap: n => p.screenshot({ path: `${out}/live-${n}-${width}.png` }), close: () => ctx.close() };
}
const flow = width => async () => {
  const tag = `(${width})`, [taskRule, askRule, ideaRule] = width === 390 ? ['quarter-turns', 'all-lamps', 'hint-once'] : ['fixed-mirrors', 'no-stacking', 'lamps-block'];
  await step(`${width}: a half-written line survives closing the document, and goes with the task`, async () => {
    const s = await open(width), { p } = s;
    await s.pick(taskRule); await s.press(s.offer('Ask')); await s.field.fill(`Bigger bolt ${tag}`);
    if (s.phone) { await s.press(p.locator('[data-rule-box] button[aria-label="Never mind"]')); await s.press(p.locator('[data-doc-back]')); }
    else { await p.keyboard.press('Escape'); await s.press(p.locator('[data-doc-close]')); }
    await p.locator('[data-doc-reader]').waitFor({ state: 'detached' });
    await s.press(p.locator(`[data-doc-row="${DOC}"] [data-opens]`));
    await s.pick(taskRule); await s.press(s.offer('Task'));
    assert.equal(await s.field.inputValue(), `Bigger bolt ${tag}`);
    await s.snap('draft');
    await p.keyboard.press('Enter');
    const t = await until('the task on disk', () => read('next.json').find(x => x.text.startsWith(`Bigger bolt ${tag}`)));
    console.log('task:', JSON.stringify(t)); assert.equal(t.passage.rule, taskRule); assert.ok(t.text.includes(`From the rule ${taskRule} in`));
    if (s.phone) { await p.locator('[data-sent-note]').waitFor(); await s.snap('note'); }
    await s.contents(); await s.sent(`Bigger bolt ${tag}`).waitFor(); await s.close();
  });
  await step(`${width}: a question and an idea`, async () => {
    const s = await open(width);
    await s.send('Ask', askRule, `Why not? ${tag}`);
    await until('the question on disk', () => read('questions.json').some(q => q.text.startsWith(`Why not? ${tag}`) && !q.brainstorm && q.passage.rule === askRule));
    await s.send('Idea', ideaRule, `Walk past ${tag}`);
    await until('the idea on disk', () => read('questions.json').some(q => q.text.startsWith(`Walk past ${tag}`) && q.brainstorm && q.passage.rule === ideaRule));
    await s.close();
  });
  for (const [what, text, rule] of [['the card', `Bigger bolt ${tag}`, taskRule], ['the answer', `Why not? ${tag}`, askRule], ['the idea', `Walk past ${tag}`, ideaRule]])
    await step(`${width}: after a reload, listed; from ${what} back to the rule`, async () => {
      const s = await open(width), { p } = s;
      await s.contents();
      if (what === 'the answer') await s.sent(text).getByText('Answered in For you').waitFor();
      await s.press(s.sent(text).locator('[data-opens]'));
      const link = p.locator('[data-from-rule] a').first(); await link.waitFor(); await p.waitForTimeout(600);
      await s.snap(what.split(' ').pop());
      await s.press(link);
      await s.atRule(rule, `${width} from ${what}`);
      await s.snap(`${what.split(' ').pop()}-back`);
      await s.close();
    });
  await step(`${width}: the link as an address, as an agent has it`, async () => {
    const link = /\/\?project=\S+?(?=\):)/.exec(read('next.json').find(x => x.text.startsWith(`Bigger bolt ${tag}`)).text)[0];
    const s = await open(width, link); await s.atRule(taskRule, `${width} at ${link}`); await s.close();
  });
};
try {
  await Promise.all([flow(1440)(), flow(390)()]);
  if (failed.length) process.exitCode = 1; else console.log('live ok');
} finally { await b.close(); srv.kill(); fs.rmSync(dir, { recursive: true, force: true }); }
