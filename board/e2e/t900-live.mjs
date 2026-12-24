#!/usr/bin/env node
// T900's live round trip with the real agent, on the real board server (core/board/server.mjs) over a scratch project: a
// new idea answered on Opus, Sonnet picked, a reply sent, and the model that wrote each answer read from Claude's own
// transcript, with what each reply cost.
//   node board/e2e/t900-live.mjs <this tree's built board/dist> [--fable]   by clicks at 1440 (board/e2e/t900-pc.sh live);
//                                                                           --fable picks Fable after Sonnet for a third reply
// It doesn't load the real tool guard: RINGMASTER_HARNESS is an empty folder, so the asker's hook finds no guard there and
// refuses every tool. The guard has its own tests.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const FABLE = process.argv.includes('--fable');
const root = path.resolve(new URL('../..', import.meta.url).pathname), dist = path.resolve(process.argv.slice(2).find(a => !a.startsWith('--')) ?? 'board/dist');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't900-live-')), repo = path.join(dir, 'proj'), data = rel => path.join(repo, '.ringmaster', rel);
const put = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === 'string' ? v : JSON.stringify(v, null, 2)); };
const read = (f, or) => { try { return JSON.parse(fs.readFileSync(data(f), 'utf8')); } catch { return or; } };
put(data('config.json'), { name: 'proj' });
put(data('decisions.json'), { decide: [], look: [], run: [] });
put(data('team-status.json'), { updated: new Date().toISOString(), people: [{ who: 'PM', now: 'Reading', since: new Date().toISOString(), next: [] }], done: [] });
for (const f of ['taken', 'next', 'todo', 'questions']) put(data(f + '.json'), []);
put(path.join(repo, 'README.md'), '# proj\n\nA puzzle about wires that carry light.\n');
put(path.join(dir, 'machine.json'), { designer: 'Sam', projects: [repo], previewsDir: path.join(dir, 'previews') });

const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('RINGMASTER_') && k !== 'INVOCATION_ID' && !/^CLAUDE_?CODE|^CLAUDECODE/.test(k)));
const srv = spawn('node', [path.join(root, 'core/board/server.mjs')], { env: { ...env, RINGMASTER_CONFIG: dir + '/machine.json', RINGMASTER_HARNESS: dir + '/h', RINGMASTER_STATE: dir + '/state', RINGMASTER_STATE_ROOT: dir + '/state', RINGMASTER_BOARD_PORT: '0', RINGMASTER_BOARD_DIST: dist, RINGMASTER_NOTIFY: 'off', RINGMASTER_USAGE_DIR: dir + '/usage' }, stdio: ['ignore', 'pipe', 'inherit'] });
const base = await new Promise((res, rej) => { let said = ''; srv.stdout.on('data', d => { said += d; const port = /localhost:(\d+)/.exec(said)?.[1]; if (port) res(`http://localhost:${port}/`); }); srv.once('exit', () => rej(new Error('server exited: ' + said))); });
const until = async (what, f, ms = 150_000) => { for (const end = Date.now() + ms; ;) { let v; try { v = await f(); } catch {} if (v) return v; if (Date.now() > end) throw new Error('never: ' + what); await new Promise(r => setTimeout(r, 300)); } };
const under = (d, name) => (fs.existsSync(d) ? fs.readdirSync(d, { recursive: true }).filter(f => String(f).endsWith(name)).map(f => path.join(d, String(f))) : []);
/** the models that wrote the session's messages, in order, from Claude's transcript of it */
const wrote = id => under(path.join(process.env.CLAUDE_CONFIG_DIR ?? path.join(os.homedir(), '.claude'), 'projects'), `${id}.jsonl`).flatMap(f => fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)))
  .filter(l => l.type === 'assistant' && l.message?.model).map(l => l.message.model);
const session = id => { for (const f of [data('asker-sessions.json'), ...under(dir, 'asker-sessions.json')]) { try { const s = JSON.parse(fs.readFileSync(f, 'utf8'))[id]; if (s) return s; } catch {} } };
const answered = async (find, model, before) => {
  const q = await until('the message kept', () => read('questions.json', []).find(find));
  const a = await until(`${model}'s answer to ${q.id}`, () => { const x = read('question-answers.json', {})[q.id]; if (x?.failed) throw new Error(x.text); return x; });
  const s = await until('its session', () => { const v = session(q.followUp ?? q.id); return v?.model === model && v; }, 10_000), models = wrote(s.session);
  console.log(JSON.stringify({ asked: q.text, of: q.model ?? '(none picked)', answer: a.text.split('\n')[0].slice(0, 160), session: s.session.slice(0, 8), kept: s.model, wroteLast: models.at(-1), runningTotal: s.total, thisReply: +((s.total ?? 0) - (before?.total ?? 0)).toFixed(4) }));
  assert.match(String(models.at(-1)), new RegExp(model), `${model} wrote it`);
  if (before) assert.equal(s.session, before.session, 'the same session');
  return { q, ...s };
};
const FIRST = 'In one short sentence: should lit wires hum? My favourite pitch is A flat.', THEN = 'In one short sentence: which pitch did I say is my favourite?', LAST = 'In one short sentence: and which wires did I ask about?';
let b;
try {
  const { chromium } = await import('playwright-core');
  b = await chromium.launch({ executablePath: [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p)), headless: true });
  const p = await b.newPage({ viewport: { width: 1440, height: 900 } }); p.setDefaultTimeout(15_000);
  p.on('pageerror', e => { console.error(e); process.exitCode = 1; });
  await p.goto(new URL('?tab=idea', base).href, { waitUntil: 'load' }); await p.locator('#rm-startup').waitFor({ state: 'detached' });
  const send = async text => { const box = p.locator('[data-chat-composer] textarea'); await until('the box is on', () => box.isEnabled()); await box.fill(text); await p.getByRole('button', { name: 'Send', exact: true }).click(); };
  const pick = async (id, model) => { await p.locator('[data-model-picker]').click(); await p.locator('[role=menuitemradio]').filter({ hasText: new RegExp(`^${model}`, 'i') }).click(); await until('the pick kept', () => read('questions.json').find(q => q.id === id)?.chatModel === model, 10_000); };
  await send(FIRST);
  const one = await answered(q => q.brainstorm, 'opus');
  await pick(one.q.id, 'sonnet'); await send(THEN);
  let two = await answered(q => q.text === THEN, 'sonnet', one);
  assert.match(read('question-answers.json')[two.q.id].text, /A[- ]?flat|A♭/i, 'the chat carried over');
  if (FABLE) { await pick(one.q.id, 'fable'); await send(LAST); await answered(q => q.text === LAST, 'fable', two); }
  console.log('live ok');
} catch (e) {
  process.exitCode = 1; console.error('FAIL', e.message);
  for (const f of under(dir, 'asker.log')) console.error(fs.readFileSync(f, 'utf8').slice(-1500));
} finally { await b?.close(); srv.kill(); fs.rmSync(dir, { recursive: true, force: true }); }
