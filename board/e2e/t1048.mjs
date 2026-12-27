#!/usr/bin/env node
// T1048's live round trip and pictures, on the real board server (core/board/server.mjs) over a scratch project of made-up
// questions: an answer opened and closed in For you, or opened in Ideas, stays in For you on both of two screens and after a
// reload, no longer new; one replied to comes back new; one dismissed is gone from both, and its thread is in Ideas.
//   node board/e2e/t1048.mjs <a tree with board/dist built> [--before]      (board/e2e/t1048-pc.sh)
// Pictures (HEAVY_OUT, dark): foryou-<1440|402>-start and -closed (after opening and closing the answer), `-after`, and `-before`
// from the older tree with --before (pictures alone); dismissed-402-after, and the clip stays-402.mp4. The answers are a
// stand-in's; the server and the page are the real ones.
import { chromium } from 'playwright-core';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const BEFORE = process.argv.includes('--before'), tree = path.resolve(process.argv.slice(2).find(a => !a.startsWith('--')) ?? '.'), out = process.env.HEAVY_OUT;
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const put = (f, v, mode) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === 'string' ? v : JSON.stringify(v, null, 2), { mode }); };
const ago = m => new Date(Date.now() - m * 60_000).toISOString(), pause = ms => new Promise(r => setTimeout(r, ms));
const until = async (what, f, ms = 15_000) => { let last; for (const end = Date.now() + ms; ;) { let v; try { v = await f(); last = v; } catch (e) { last = e.message.split('\n')[0]; } if (v) return v; if (Date.now() > end) throw new Error(`never: ${what} (${JSON.stringify(last)})`); await pause(150); } };

const ASKED = { id: 'Q50', text: 'Does the ferry run at night?', answer: 'Until the harbour lamp goes out, about two hours after dusk.\n\nAfter that the ferryman sleeps on the far bank, so a late crossing needs the bridge.' };
const OTHER = { id: 'Q60', text: 'How long does snow lie on the roofs?', answer: 'About a minute, then it melts from the eaves up.' };
// read by the older rule, where opening one took it off For you: it stays off
const OLD = { id: 'Q40', text: 'Who lights the lanterns?', answer: 'The ferryman, at dusk.' };
const b = await chromium.launch({ executablePath: exe, headless: true });
const front = '.fy-deck-card[data-depth="0"]';

/** A board of its own over a fresh project with `asked` answered in it, given to `f`. */
async function board(asked, f) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't1048-live-')), repo = path.join(dir, 'proj'), data = rel => path.join(repo, '.ringmaster', rel), read = rel => JSON.parse(fs.readFileSync(data(rel), 'utf8')), opened = [];
  const talks = [{ id: 'Q10', name: 'Lanterns that drift', you: 'Could the lanterns drift with the wind?', agent: 'Yes. A slow drift reads best.' }, { id: 'Q20', name: 'How a tide is shown', you: 'How do other games show the tide turning?', agent: 'With sound and a line of foam.' }];
  put(data('config.json'), { name: 'proj' });
  put(data('team-status.json'), { updated: ago(0), people: [{ who: 'PM', now: 'Reading reports', since: ago(30), next: [] }], done: [] });
  for (const f of ['todo.json', 'next.json', 'taken.json']) put(data(f), []);
  put(data('decisions.json'), { decide: [], run: [], look: [] });
  put(data('board-ids.json'), { last: { T: 100, Q: 900, F: 0, D: 0 }, queued: {}, done: {} });
  put(data('questions.json'), [...talks.map(t => ({ id: t.id, at: ago(90), text: t.you, brainstorm: true, read: ago(1) })), { id: OLD.id, at: ago(80), text: OLD.text, read: ago(70) }, ...asked.map((q, n) => ({ id: q.id, at: ago(35 - n), text: q.text }))]);
  put(data('question-answers.json'), { ...Object.fromEntries(talks.map(t => [t.id, { at: ago(89), text: t.agent, name: t.name, stand: 'Being talked through' }])), [OLD.id]: { at: ago(79), text: OLD.answer }, ...Object.fromEntries(asked.map((q, n) => [q.id, { at: ago(33 - n), text: q.answer }])) });
  put(path.join(dir, 'machine.json'), { designer: 'Sam', projects: [repo], previewsDir: path.join(dir, 'previews') });
  put(path.join(repo, 'README.md'), '# proj\n\nA small harbour town you walk through at dusk.\n');
  put(path.join(dir, 'claude'), `#!/usr/bin/env node
process.stdin.on('data', () => {}); process.stdin.on('end', () => setTimeout(() => console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, session_id: 's1', total_cost_usd: 0, result: 'Only when the lamp is lit.' })), 800));
`, 0o755);
  spawnSync('git', ['init', '-q', '-b', 'main', repo]);
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(RINGMASTER_|HEAVY_|CLAUDE_?CODE|INVOCATION_ID$)/.test(k))), RINGMASTER_CONFIG: `${dir}/machine.json`, RINGMASTER_HARNESS: `${dir}/h`, RINGMASTER_STATE: `${dir}/state`, RINGMASTER_STATE_ROOT: `${dir}/state`, RINGMASTER_IDEAS_DIR: `${dir}/ideas`, RINGMASTER_NOTIFY: 'off', RINGMASTER_USAGE_DIR: `${dir}/usage`, RINGMASTER_CLAUDE: `${dir}/claude` };
  const srv = spawn('node', [path.join(tree, 'core/board/server.mjs')], { env: { ...env, RINGMASTER_BOARD_PORT: '0', RINGMASTER_BOARD_DIST: path.join(tree, 'board/dist') }, stdio: ['ignore', 'pipe', 'inherit'] });
  try {
    const base = await new Promise((res, rej) => { let said = ''; srv.stdout.on('data', d => { said += d; const port = /localhost:(\d+)/.exec(said)?.[1]; if (port) res(`http://localhost:${port}/`); }); srv.once('exit', () => rej(new Error('server exited: ' + said))); });
    const open = async width => {
      const phone = width < 500, ctx = await b.newContext({ viewport: { width, height: phone ? 874 : 900 }, deviceScaleFactor: 2, colorScheme: 'dark', isMobile: phone, hasTouch: phone, reducedMotion: 'reduce' }), p = await ctx.newPage();
      p.setDefaultTimeout(10_000); p.on('pageerror', e => { console.error('page error', width, e.message); process.exitCode = 1; });
      const s = { p, width, phone };
      s.press = async l => { await (phone ? l.tap() : l.click()); await pause(600); };
      s.go = async () => {
        await p.goto(new URL('?mode=dark&tab=idea', base).href, { waitUntil: 'load' });
        await p.locator('#rm-startup').waitFor({ state: 'detached' }); await p.evaluate(() => document.fonts.ready); await p.addStyleTag({ content: '.fy-bar { animation: none !important; }' }); await pause(1000);
        if (await p.locator('[data-guide-close]').count()) await s.press(p.locator('[data-guide-close]').first());
      };
      s.toList = async () => { if (phone) await s.press(p.locator('[data-pills] button:visible').first()); };
      /** What the bar says: how many wait, and how many of them are new. */
      s.says = async () => { const l = await p.locator('.fy-bar').getAttribute('aria-label'); return [Number(/(\d+) items?/.exec(l)?.[1] ?? 0), Number(/(\d+) unread/.exec(l)?.[1] ?? 0)].join(' '); };
      s.isOpen = async () => (await p.locator('.fy-floating').getAttribute('data-open')) === 'true';
      s.deck = async () => { if (!await s.isOpen()) await s.press(p.locator('.fy-bar')); await pause(500); };
      s.cards = () => p.locator('[data-stack-card]').evaluateAll(l => l.map(x => x.dataset.stackCard).sort());
      s.answer = () => p.locator('[role=dialog]:has([data-answer-scroll])');
      s.openAnswer = async q => { await s.press(p.locator(`${front} [data-stack-card="answer-${q.id}"]`).getByText(q.text).first()); await s.answer().waitFor(); await pause(500); };
      s.closeAnswer = async () => { await s.press(s.answer().getByRole('button', { name: 'Close', exact: true })); await s.answer().waitFor({ state: 'detached' }); await pause(700); };
      s.shut = async () => { if (await s.isOpen()) { await p.keyboard.press('Escape'); await pause(700); } };
      /** Its row in Ideas, wherever it is: the questions with no idea are folded at the foot. */
      s.inIdeas = async q => { await s.toList(); const fold = p.locator('[data-fold=line]:visible'); await fold.first().waitFor(); if (await fold.first().getAttribute('aria-expanded') !== 'true') await s.press(fold.first()); const row = p.locator(`li[data-id="${q.id}"]:visible`).first(); await row.waitFor(); await row.scrollIntoViewIfNeeded(); await s.press(row.getByRole('button').first()); await p.locator('.chat-transcript:visible').getByText(q.answer.split('\n')[0]).first().waitFor(); };
      s.shot = async name => { if (out) await p.screenshot({ path: `${out}/${name}-${BEFORE ? 'before' : 'after'}.png` }); };
      s.close = () => ctx.close();
      opened.push(s); await s.go(); return s;
    };
    await f({ open, q: id => read('questions.json').find(q => q.id === id) });
  } catch (e) { if (out) for (const s of opened) await s.p.screenshot({ path: `${out}/failed-${s.width}.png` }).catch(() => {}); throw e; } finally { for (const s of opened) await s.close().catch(() => {}); srv.kill(); await pause(300); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); }
}
const step = async (name, f) => { const t = Date.now(); try { await f(); console.log('ok  ', name, `(${((Date.now() - t) / 1000).toFixed(1)}s)`); } catch (e) { process.exitCode = 1; console.error('FAIL', name, '·', e.message.split('\n').slice(0, 8).join(' | ')); } };

/** For you's stack with one answer in it, before and after it is opened and closed. */
const pictures = width => step(`pictures ${width}${BEFORE ? ' before' : ''}`, () => board([ASKED], async ({ open }) => {
  const s = await open(width); await s.toList(); await s.deck(); await s.shot(`foryou-${width}-start`);
  await s.openAnswer(ASKED); await s.closeAnswer(); await pause(1500);
  console.log(`     ${width}${BEFORE ? ' before' : ''}: opened and closed, For you has`, JSON.stringify(await s.cards()), '· the bar says', await s.says());
  await s.shot(`foryou-${width}-closed`);
}));

const live = () => step('live: two screens', () => board([ASKED, OTHER], async ({ open, q }) => {
  const a = await open(1440), z = await open(402), both = [a, z], say = async (what, want) => { for (const s of both) await until(`${what} at ${s.width}: ${want}`, async () => { const v = await s.says(); if (v !== want) throw new Error(v); return true; }); console.log(`     ${what}: For you ${want.split(' ')[0]}, new ${want.split(' ')[1]}, on both`); };
  await z.toList(); await say('at first', '2 2');
  // opened and closed at 402 (its own front card is read there by being shown, so 1440 is the one that hears it)
  await z.deck(); while (!await z.p.locator(`${front} [data-stack-card="answer-Q50"]`).count()) { await z.p.keyboard.press('ArrowDown'); await pause(500); }
  await z.openAnswer(ASKED); await z.closeAnswer(); await z.shut();
  await until('the server has it opened', () => q('Q50').opened); assert.ok(!q('Q50').read, 'and nothing says it was acted on');
  await until('1440 hears it', async () => await a.says() === '2 1');
  // the other one opened in Ideas, at 1440
  await a.inIdeas(OTHER); await until('opened in Ideas', () => q('Q60').opened); assert.ok(!q('Q60').read);
  await say('one opened in For you, one in Ideas', '2 0');
  for (const s of both) { await s.go(); await s.toList(); assert.deepEqual(await s.cards(), ['answer-Q50', 'answer-Q60'], `after a reload at ${s.width}`); }
  await say('after a reload', '2 0');
  // a reply takes it off, and its answer is new again: also on a page that had read the one before and was closed meanwhile
  await z.deck(); for (let i = 0; i < 2; i++) { await z.p.keyboard.press('ArrowDown'); await pause(500); } await z.shut();
  const kept = await z.p.evaluate(() => Object.entries(localStorage).filter(([k]) => k.startsWith('rm-foryou-read:')).map(([, v]) => v).join());
  assert.ok(['answer-Q50', 'answer-Q60'].every(k => kept.includes(k)), `402 has read both itself: ${kept}`);
  await z.p.goto('about:blank');
  await a.deck(); while (!await a.p.locator(`${front} [data-stack-card="answer-Q60"]`).count()) { await a.p.keyboard.press('ArrowDown'); await pause(500); }
  await a.openAnswer(OTHER); const box = a.answer().locator('textarea').first(); await box.fill('And in the frost?'); await a.press(a.answer().getByRole('button', { name: 'Send', exact: true }));
  await until('a reply clears both marks', () => { const x = q('Q60'); return !x.read && !x.opened; });
  await until('and it is off For you while it waits', async () => (await a.says()).startsWith('1 '), 5000);
  await until('its answer is back in For you', async () => (await a.says()).startsWith('2 '), 20_000);
  assert.ok(!q('Q60').opened, 'nobody opened it yet');
  await z.go(); await z.toList(); await until('and new at 402, which had read the one before', async () => { const v = await z.says(); if (v !== '2 1') throw new Error(v); return true; });
  assert.ok(await z.p.locator('.fy-deck-card[data-unread]:has([data-stack-card="answer-Q60"])').count(), 'with its amber edge'); console.log('     replied to on 1440 with 402 closed: the next answer is new at 402');
  if (await a.answer().count()) await a.closeAnswer(); await a.shut();
  // Dismiss, at 402
  await z.deck(); while (!await z.p.locator(`${front} [data-stack-card="answer-Q50"]`).count()) { await z.p.keyboard.press('ArrowDown'); await pause(500); }
  await z.press(z.p.locator(front).getByRole('button', { name: 'Dismiss', exact: true })); await z.shut();
  await until('the server has it', () => q('Q50').read); assert.ok(!q('Q50').dismissed, 'the thread is kept');
  for (const s of both) await until(`gone at ${s.width}`, async () => (await s.cards()).join() === 'answer-Q60');
  for (const s of both) { await s.go(); await s.toList(); assert.deepEqual(await s.cards(), ['answer-Q60'], `still gone after a reload at ${s.width}`); await s.inIdeas(ASKED); console.log(`     dismissed, and its thread is in Ideas at ${s.width}`); }
  await z.shot('dismissed-402');
}));

const clip = () => step('clip: open, close, still there, Dismiss', () => board([ASKED], async ({ open }) => {
  const s = await open(402), { p } = s, at = fs.mkdtempSync(path.join(os.tmpdir(), 't1048-clip-')), frames = [];
  await s.toList(); const cdp = await p.context().newCDPSession(p);
  cdp.on('Page.screencastFrame', f => { const png = `${at}/${String(frames.length).padStart(4, '0')}.png`; fs.writeFileSync(png, Buffer.from(f.data, 'base64')); frames.push([png, f.metadata.timestamp]); void cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }); });
  await cdp.send('Page.startScreencast', { format: 'png' }); await pause(1000);
  await s.deck(); await pause(900); await s.openAnswer(ASKED); await pause(1300); await s.closeAnswer(); await pause(900); await s.shut(); await pause(1000);
  await s.deck(); await pause(1200); await s.press(p.locator(front).getByRole('button', { name: 'Dismiss', exact: true })); await pause(7000);
  await cdp.send('Page.stopScreencast'); const end = Date.now() / 1000;
  fs.writeFileSync(`${at}/list`, frames.map(([f, t], n) => `file '${f}'\nduration ${Math.max(0.02, (frames[n + 1]?.[1] ?? end) - t).toFixed(3)}`).join('\n') + `\nfile '${frames.at(-1)[0]}'\n`);
  const r = spawnSync('ffmpeg', ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', `${at}/list`, '-vf', 'fps=30,scale=trunc(iw/2)*2:trunc(ih/2)*2', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', `${out}/stays-402.mp4`], { encoding: 'utf8' });
  fs.rmSync(at, { recursive: true, force: true }); assert.equal(r.status, 0, r.stderr ?? String(r.error));
}));

try { await Promise.all([...(out ? [pictures(1440), pictures(402)] : []), ...(BEFORE ? [] : [live(), ...(out ? [clip()] : [])])]); } finally { await b.close(); }
if (!process.exitCode) console.log(BEFORE ? 'pictures ok' : 'all ok');
