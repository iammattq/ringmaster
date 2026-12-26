#!/usr/bin/env node
// T868's live round trip, on the real board server (core/board/server.mjs) over a scratch project: a reply sent and
// answered in an open chat (1440, mouse; 402, touch), the screen-reader notice said and emptied at the next send, a task
// made from its option; then card 17's table: Park, Drop and Decided asked for in the chat and pressed, on each kind of
// idea, read back from disk; no Park or Drop button in any of them. The answers are a stand-in's (RINGMASTER_CLAUDE),
// so no Claude runs. No pictures.
//   node board/e2e/t868-live.mjs <this tree's built board/dist>   (board/e2e/t868-pc.sh live)
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const dist = path.resolve(process.argv[2] ?? 'board/dist'), root = path.resolve(new URL('../..', import.meta.url).pathname);
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't868-live-')), repo = path.join(dir, 'proj'), data = rel => path.join(repo, '.ringmaster', rel);
const put = (f, v, mode) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === 'string' ? v : JSON.stringify(v, null, 2), { mode }); };
const read = f => JSON.parse(fs.readFileSync(data(f), 'utf8'));
const ago = m => new Date(Date.now() - m * 60_000).toISOString();
const REASON = { park: 'waits for the light model', drop: 'the map is too busy for it', decided: 'three pitches by length' };
const ANSWER = `Three pitches first.\n\nOptions:\na. Task: Hum in three pitches\nb. Park: ${REASON.park}\nc. Drop: ${REASON.drop}\nd. Decided: ${REASON.decided}`;
const VERBS = ['park', 'drop', 'decided'];
// card 17's kinds: three ideas each, one a verb
const talk = n => ({ id: `Q${n}`, at: ago(50), text: `Idea ${n}`, brainstorm: true }), asked = n => ({ id: `Q${n}`, at: ago(50), text: `Question ${n}`, task: `T${n}`, archived: ago(40) });
const KINDS = { active: ['Q11', 'Q12', 'Q13'], parked: ['Q21', 'Q22', 'Q23'], 'a question made into a card': ['Q31', 'Q32', 'Q33'], 'a To do note': ['T41', 'T42', 'T43'] };
const qs = [talk(1), talk(2), talk(11), talk(12), talk(13), talk(21), talk(22), talk(23), asked(31), asked(32), asked(33)];
put(data('config.json'), { name: 'proj' });
put(data('decisions.json'), { decide: [], look: [], run: [] });
put(data('team-status.json'), { updated: ago(0), people: [{ who: 'PM', now: 'Reading reports', since: ago(30), next: [] }], done: [] });
put(data('taken.json'), []);
put(data('next.json'), [31, 32, 33, 60].map(n => ({ id: `T${n}`, at: ago(40), text: `Card ${n}` })));
put(data('todo.json'), [41, 42, 43, 44].map(n => ({ id: `T${n}`, at: ago(45), text: `Note ${n}` })));
put(data('ids.json'), { last: { T: 60, Q: 50, F: 0, D: 0 }, queued: {}, done: {} });
put(data('questions.json'), qs);
put(data('question-answers.json'), Object.fromEntries(qs.map(q => [q.id, { at: ago(49), text: 'It could work.' }])));
put(data('ideas.json'), Object.fromEntries(KINDS.parked.map(id => [id, { parked: { at: ago(30), reason: 'not now' } }])));
// the two study rows: one open, one decided whose card is still open
const page = t => `<!doctype html><title>${t}</title><p>${t}</p>`;
put(path.join(dir, 'previews/open-study/index.html'), page('An open study'));
put(path.join(dir, 'previews/decided-study/index.html'), page('A decided study'));
put(path.join(dir, 'previews/.studies.json'), { 'open-study': { project: 'proj', at: ago(60), note: 'B reads best' }, 'decided-study': { project: 'proj', at: ago(60), card: 'T60' } });
put(data('studies-outcomes.json'), { 'decided-study': { how: 'go', at: ago(20), decided: { how: 'go', at: ago(20) } } });
put(path.join(dir, 'machine.json'), { designer: 'Sam', projects: [repo], previewsDir: path.join(dir, 'previews') });
put(path.join(dir, 'claude'), `#!/usr/bin/env node
process.stdin.resume(); setTimeout(() => { console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: ${JSON.stringify(ANSWER)}, session_id: 's1', total_cost_usd: 0 })); process.exit(0); }, 700);
`, 0o755);

const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('RINGMASTER_') && k !== 'INVOCATION_ID'));
const srv = spawn('node', [path.join(root, 'core/board/server.mjs')], { env: { ...env, RINGMASTER_CONFIG: dir + '/machine.json', RINGMASTER_HARNESS: dir + '/h', RINGMASTER_STATE: dir + '/state', RINGMASTER_STATE_ROOT: dir + '/state', RINGMASTER_BOARD_PORT: '0', RINGMASTER_BOARD_DIST: dist, RINGMASTER_NOTIFY: 'off', RINGMASTER_CLAUDE: dir + '/claude', RINGMASTER_USAGE_DIR: dir + '/usage' }, stdio: ['ignore', 'pipe', 'inherit'] });
const base = await new Promise((res, rej) => { let said = ''; srv.stdout.on('data', d => { said += d; const port = /localhost:(\d+)/.exec(said)?.[1]; if (port) res(`http://localhost:${port}/`); }); srv.once('exit', () => rej(new Error('server exited: ' + said))); });
const b = await chromium.launch({ executablePath: exe, headless: true });
const until = async (what, f, ms = 20000) => { for (const end = Date.now() + ms; ;) { let v; try { v = await f(); } catch {} if (v) return v; if (Date.now() > end) throw new Error('never: ' + what); await new Promise(r => setTimeout(r, 150)); } };
const failed = [];
const step = async (name, f) => { try { await f(); console.log('ok  ', name); } catch (e) { failed.push(name); console.error('FAIL', name, '·', e.message.split('\n').slice(0, 5).join(' | ')); } };
async function open(width, id) {
  const phone = width === 402, p = await b.newPage({ viewport: { width, height: phone ? 874 : 900 }, isMobile: phone, hasTouch: phone });
  p.setDefaultTimeout(15000);
  p.on('pageerror', e => { console.error(e); process.exitCode = 1; });
  await p.goto(new URL(`?tab=idea&idea=${encodeURIComponent(id)}`, base).href, { waitUntil: 'load' });
  await p.locator('#rm-startup').waitFor({ state: 'detached' });
  await p.locator(`[data-pane="chat"][data-idea="${id}"]`).waitFor();
  const chat = p.locator('[data-pane="chat"][data-idea]'), box = p.locator('[data-chat-composer] textarea');
  const send = async words => { await box.fill(words); await p.getByRole('button', { name: 'Send', exact: true }).click(); };
  return { p, chat, box, send, press: async l => { await (phone ? l.tap() : l.click()); await p.waitForTimeout(500); } };
}
const noButtons = async (chat, what) => {
  const names = (await chat.locator('button').allInnerTexts()).map(t => t.trim());
  assert.ok(!names.some(n => /^(Park|Drop)\b/.test(n) && !/^(Park|Drop):/.test(n)) || /study/.test(what), `${what}: no Park or Drop button (${names.join(', ')})`);
};
try {
  await Promise.all([[1440, 'Q1'], [402, 'Q2']].map(([w, id]) => step(`${w}: a reply sent and answered; the notice; a task from its option`, async () => {
    const { p, chat, box, send, press } = await open(w, id), said = p.locator('[data-chat-said]');
    assert.equal(await said.textContent(), '');
    await send('What first?');
    await chat.getByText('Three pitches first.').waitFor();
    const words = await until('the notice', () => said.textContent());
    assert.match(words, /has replied$/);
    const kept = read('questions.json').find(q => q.followUp === id && q.text === 'What first?');
    assert.equal(read('question-answers.json')[kept.id].text, ANSWER);
    await box.fill('And then?'); await p.getByRole('button', { name: 'Send', exact: true }).click();
    await until('the notice emptied', async () => (await said.textContent()) === '', 3000);
    await until('and said again', async () => /has replied$/.test(await said.textContent()));
    await press(chat.locator('[data-makes="task"] button').last());
    await until('the task queued', () => read('next.json').some(t => t.question === id));
    console.log(w, 'said:', JSON.stringify(words), '· queued:', JSON.stringify(read('next.json').filter(t => t.question === id).map(t => [t.id, t.text.slice(0, 40)])));
    await p.close();
  })));
  const rows = Object.entries(KINDS).flatMap(([kind, ids]) => ids.map((id, n) => ({ kind, id, verb: VERBS[n] })));
  await Promise.all(Array.from({ length: 3 }, async () => {
    for (let r; (r = rows.shift());) await step(`${r.kind}: ${r.verb}`, async () => {
      const { p, chat, box, send, press } = await open(1440, r.id);
      await noButtons(chat, r.kind);
      assert.equal(await box.count(), 1, 'a reply box');
      assert.equal(await chat.locator('[data-pick-up]').count(), r.kind === 'parked' || r.kind === 'a To do note' ? 1 : 0, 'Pick up');
      await send(`${r.verb} it?`);
      await chat.getByText('Three pitches first.').waitFor();
      const now = await chat.getAttribute('data-idea'), marks = () => read('ideas.json')[now] ?? {};
      if (r.kind === 'a To do note') { assert.notEqual(now, r.id); assert.ok(!read('todo.json').some(t => t.id === r.id), 'it left To do'); }
      if (r.kind === 'parked') assert.equal(marks().parked, undefined, 'a reply makes it Active again (T1027)');
      await press(chat.locator(`[data-makes="${r.verb}"] button`).last());
      if (r.verb === 'drop') { // it asks first and deletes for good (T1028)
        if (r.kind === 'a question made into a card') { await p.locator('[data-drop-no]').waitFor(); assert.equal(await p.locator('[data-drop-yes]').count(), 0, 'its task keeps it'); return p.close(); }
        await p.locator('[data-drop-yes]:enabled').waitFor(); assert.ok(read('questions.json').some(q => q.id === now), 'nothing dropped yet');
        await press(p.locator('[data-drop-yes]')); await until('gone from the chats', () => !read('questions.json').some(q => q.id === now)); return p.close();
      }
      if (r.verb === 'decided') await until('decided on disk', () => { const s = JSON.stringify(read('questions.json').find(q => q.id === now)); return s.includes(REASON.decided) || JSON.stringify(marks()).includes(REASON.decided); });
      else await until(`${r.verb} on disk`, () => marks().parked?.reason === REASON[r.verb]);
      const count = await until('pressed once', async () => (await chat.locator(`[data-makes="${r.verb}"]`).count()) === 0);
      assert.ok(count); await noButtons(chat, r.kind);
      await p.close();
    });
  }));
  await step('an open study: its own buttons, with Drop, and no reply box', async () => {
    const { p, chat, box } = await open(1440, 'study:open-study'), names = await chat.locator('button').allInnerTexts();
    console.log('study buttons:', JSON.stringify(names)); assert.ok(names.some(n => /^Drop/.test(n.trim()))); assert.equal(await box.count(), 0); await p.close();
  });
  await step('a decided study, active while its card is open: no Park button, no reply box', async () => {
    const { p, chat, box } = await open(1440, 'study:decided-study'), names = await chat.locator('button').allInnerTexts();
    console.log('decided study buttons:', JSON.stringify(names)); assert.ok(!names.some(n => /^(Park|Drop)/.test(n.trim()))); assert.equal(await box.count(), 0); await p.close();
  });
  if (failed.length) process.exitCode = 1; else console.log('live ok');
} finally { await b.close(); srv.kill(); fs.rmSync(dir, { recursive: true, force: true }); }
