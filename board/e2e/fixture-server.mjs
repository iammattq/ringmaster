#!/usr/bin/env node
// A stand-in for `ringmaster board`, for browser checks and captures on the PC (where the project isn't): serves the
// built page, a sample project's BoardState (fixture/state.json: invented, no real names or text), its images through
// /api/file, the live socket, and the actions, applied in memory the way core/board/actions.mjs applies them to files.
// `?project=sample-site` is the sample's second project (fixture/state-site.json), for the switcher.
// `?fixture=ideas` (ideas-empty, ideas-many) is the new shape's sample board (T535: fixture/ideas.mjs), a project of its own.
// Times in the fixture are shifted so it reads as recorded just now. The socket carries a pulse every 3 s with no live
// data (T173), as the real server's does. Hooks for tests:
//   POST /__fixture/version {"version": "…"}   the harness version changes (the page's reload rules)
//   POST /__fixture/fail-next                  the next action answers 503 "updating" (the page retries once)
//   POST /__fixture/solo                       only one project is registered (the switcher's name is plain text)
//   POST /__fixture/pair                       a visual decision joins sample-app: a look pinned over its decide (fixture/pair.json, T36)
//   GET  /__fixture/bells                      the bell lines the actions would ring (start and queue, with images)
//   POST /__fixture/assets {"broken": true}    /assets/ answers 404 (a reload onto a page whose assets aren't there, T62)
//   GET  /__fixture/client-errors              what the page posted to /api/client-error (T62)
//   POST /__fixture/withdraw {"id", "why", "repost"?: {"id", "title"}}   the PM withdraws a decide (its pm-log line, as
//                                              `ringmaster withdraw` writes it), and re-posts it under a new id (T292)
//   POST /__fixture/answer {"project", "id", "text"}   the answer to a question's turn still waiting (T538: the idea's chat)
//   POST /__fixture/stage {"id", "stage", "start"?}   a card's stage and steps (T809: a card entering Building and advancing)
//   POST /__fixture/reset                    sample-app's state as it loaded, the actions undone (T213: a check that changes it, then frames)
//   POST /__fixture/card-chat-delta {"id", "text"}   a card host's reply so far, to the open pages as the server's
//                                              card-chat-delta (T453)
// GET /api/story?id= answers a card's story (T570) from the state's `stories`.
// GET /api/card-chat?id= answers a card's thread from fixture/card-chats.json's `lines` (T453) and `history` (T503); its card-chat, card-note,
// card-wake and card-stop actions change those threads and sample-app's cardChats in memory, as T451/T452's would.
// A project it doesn't know answers /api/state with 404 { ok: false, error }, as the real server does (T62).
// A to-do's images (T23) go through the real server's rules (core/board/actions.mjs saveImage): POST /api/upload keeps
// them in a scratch folder, GET /api/attachment serves them. A screen recording (T229: MP4, MOV or WebM, 30 MB) too,
// served in ranges as the real server serves it.
//   node e2e/fixture-server.mjs [port]      (serves ../dist, or FIXTURE_DIST; no port, or 0, asks the OS for a free one: the first line printed says which)
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import os from 'node:os';
import { accept } from '../../core/board/ws.mjs';
import { IMAGE, RECORDING, SVG_CSP, imageFile, saveImage, tooBig } from '../../core/board/actions.mjs';
import { apply } from '../src/apply.mjs';

const here = path.dirname(new URL(import.meta.url).pathname);
// FIXTURE_DIST serves another build (T62: main's, beside this branch's)
const dist = process.env.FIXTURE_DIST ? path.resolve(process.env.FIXTURE_DIST) : path.join(here, '..', 'dist');
const port = Number(process.argv[2] || 0);
const load = f => JSON.parse(fs.readFileSync(path.join(here, 'fixture', f), 'utf8'));
const raw = process.env.FIXTURE_STATE ? JSON.parse(fs.readFileSync(process.env.FIXTURE_STATE, 'utf8')) : load('state.json');
// FIXTURE_NOW (ISO): the clock the times are shifted to, for captures whose pairs must read alike (the page's clock
// pinned to it too)
const shift = (process.env.FIXTURE_NOW ? Date.parse(process.env.FIXTURE_NOW) : Date.now()) - Date.parse(raw.recordedAt);
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const movedBy = (v, shift) => (typeof v === 'string' && ISO.test(v) ? new Date(Date.parse(v) + shift).toISOString() : typeof v === 'string' && DAY.test(v) ? new Date(Date.parse(v + 'T12:00:00Z') + shift).toISOString().slice(0, 10) : Array.isArray(v) ? v.map(x => movedBy(x, shift)) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === 'pricesAt' ? x : movedBy(x, shift)])) : v);
const moved = v => movedBy(v, shift);
// each project's state by name; the first is the default, as on the real server
const states = { 'sample-app': moved(raw), 'sample-site': moved(load('state-site.json')) };
// T535: the new shape's boards (fixture/ideas.mjs writes them), each a project of its own, its times shifted from its own
// clock: `?fixture=ideas` (or ideas-empty, ideas-many) on the page's address goes to `?project=<it>`, which is all the
// page's calls carry
const FIXTURES = ['ideas', 'ideas-empty', 'ideas-many', 'ideas-chat', 'ideas-track'];
const loadFixture = name => { const r = load(name + '.json'); return movedBy(r, (process.env.FIXTURE_NOW ? Date.parse(process.env.FIXTURE_NOW) : Date.now()) - Date.parse(r.recordedAt)); };
for (const name of FIXTURES) states[name] = loadFixture(name);
// T539: the ideas fixtures' saved concepts, by slug (fixture/ideas.mjs writes them)
const CONCEPTS = load('concepts.json');
const nameOf = url => (url.searchParams.get('project') in states ? url.searchParams.get('project') : 'sample-app');
let failNext = false, assetsBroken = false;
const clientErrors = [];
// the scratch project the images go in (its .ringmaster/attachments/), and the bell lines, in memory
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'fixture-board-'));
process.on('exit', () => fs.rmSync(scratch, { recursive: true, force: true }));
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => process.exit(0));
// T538: the picture ideas-chat's image message shows
fs.mkdirSync(path.join(scratch, '.ringmaster', 'attachments'), { recursive: true });
fs.copyFileSync(path.join(here, 'fixture', 'screenshot.jpg'), path.join(scratch, '.ringmaster', 'attachments', 'chat-sample.jpg'));
const bells = [];
const clients = new Map(); // socket -> project name
const push = name => { for (const [c, n] of clients) if (n === name) c.send(JSON.stringify({ type: 'state', state: states[name] })); };
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.jpg': 'image/jpeg', '.png': 'image/png', '.woff2': 'font/woff2', '.woff': 'font/woff', '.svg': 'image/svg+xml' };

// the card chats' threads (T453), in memory
const chatLines = load('card-chats.json').lines;
// …and their history (T503), read as the server's cardHistory would give it
const chatHistory = load('card-chats.json').history ?? {};
function cardAct(name, a) {
  const s = states[name], id = String(a.id ?? ''), b = s.cardChats?.[id] ?? { n: 0, lastAt: '', waiting: false };
  const lines = chatLines[id] ??= [], at = new Date().toISOString();
  if (a.kind === 'card-chat') { lines.push({ at, from: 'you', text: a.text }); states[name] = { ...s, cardChats: { ...s.cardChats, [id]: { ...b, n: lines.length, lastAt: at, waiting: true } } }; return null; }
  if (a.kind === 'card-note') {
    // as core/card-note.mjs sendNote: in review to the PM; no builder on the card; working on it sent; else held
    const status = b.reviewing ? 'pm' : !b.state || b.state === 'none' ? 'card' : b.state === 'working' && b.onCard ? 'sent' : 'held';
    lines.push({ at, from: 'note', text: a.text, status, ...(b.member ? { member: b.member } : {}), ...(a.scope ? { scope: true } : {}) });
    states[name] = { ...s, cardChats: { ...s.cardChats, [id]: { ...b, n: lines.length, held: (b.held ?? 0) + (status === 'held' ? 1 : 0) } } };
    return null;
  }
  if (a.kind === 'card-wake') { for (const l of lines) if (l.status === 'held') Object.assign(l, { status: 'sent', deliveredAt: at, via: 'wake' }); states[name] = { ...s, cardChats: { ...s.cardChats, [id]: { ...b, state: 'working', held: 0, price: null } } }; return null; }
  if (a.kind === 'card-stop') { bells.push({ kind: 'card-stop', id, words: a.words }); return null; }
  return 'unknown action';
}
function act(name, a) {
  if (String(a.kind).startsWith('card-')) return cardAct(name, a);
  for (const im of a.images ?? []) if (!imageFile(scratch, im)) return `no image ${im}`;
  const item = states[name].todo.find(t => t.id === a.id);
  // a study's Archive and Restore (T400): the real server keeps them in the data folder's studies-archived.json
  if (a.kind === 'study-archive' || a.kind === 'study-unarchive') {
    const s = states[name], on = a.kind === 'study-archive';
    const st = (on ? s.studies : s.studiesArchived)?.find(x => x.name === a.name);
    if (!st) return `no study ${a.name}`;
    const { archived: _, ...back } = st;
    const studies = on ? s.studies.filter(x => x.name !== a.name) : [...s.studies, back].sort((x, y) => (x.at < y.at ? 1 : -1));
    const studiesArchived = on ? [{ ...st, archived: new Date().toISOString() }, ...(s.studiesArchived ?? [])] : s.studiesArchived.filter(x => x.name !== a.name);
    states[name] = { ...s, studies, studiesArchived };
    return null;
  }
  const r = apply(states[name], a);
  if (r.error) return r.error;
  states[name] = r.state;
  // what core/board/actions.mjs rings: start, queue and New task carry the images as absolute paths
  // Needs work on a study (T406) rings the PM: its round from the study, as the server's comes from its record
  if (a.kind === 'study-needs-work') { const st = states[name].studies.find(x => x.name === a.name); bells.push({ kind: 'study', name: a.name, title: st.title, text: a.text, url: st.url, round: st.round, ...(st.card ? { card: st.card } : {}) }); }
  // New task rings as a queue does, with the images' paths (core/board/actions.mjs case "task")
  if (a.kind === 'task') { const t = states[name].next.findLast(x => x.text === String(a.text ?? '').trim()); if (t) bells.push({ kind: 'next', id: t.id, text: t.text, ...(t.images?.length ? { images: t.images.map(i => path.join(scratch, '.ringmaster', i)) } : {}) }); }
  // T535: Park, Drop and Pick up on an idea ring the PM (core/board/actions.mjs)
  if (a.kind === 'idea-park' || a.kind === 'idea-pickup') bells.push({ kind: 'idea', id: a.id, how: a.kind === 'idea-pickup' ? 'pickup' : a.how, text: a.kind === 'idea-pickup' ? (states[name].ideas ?? []).find(i => i.id === a.id)?.title ?? '' : String(a.reason ?? '').trim() });
  if (item && (a.kind === 'start' || a.kind === 'queue')) bells.push({ kind: a.kind === 'start' ? 'start' : 'next', id: item.id, text: item.text, ...(item.images?.length ? { images: item.images.map(i => path.join(scratch, '.ringmaster', i)) } : {}) });
  return null;
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost'), name = nameOf(url);
  const asked = url.searchParams.get('project');
  // T535: ?fixture=<name> on a page's address shows that board: on to ?project=<name>, the rest of the address kept
  const fx = url.searchParams.get('fixture');
  if (fx && FIXTURES.includes(fx) && !url.pathname.startsWith('/api/') && !url.pathname.startsWith('/__fixture/') && !path.extname(url.pathname)) {
    url.searchParams.delete('fixture'); url.searchParams.set('project', fx);
    res.writeHead(302, { location: url.pathname + url.search }); return res.end();
  }
  if (url.pathname === '/api/state' && asked && !(asked in states)) { res.writeHead(404, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ ok: false, error: 'no such project' })); }
  if (url.pathname === '/__fixture/client-errors') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(clientErrors)); }
  if (url.pathname === '/api/client-error' && req.method === 'POST') {
    let body = '';
    req.on('data', d => (body += d));
    req.on('end', () => { try { clientErrors.push({ ...JSON.parse(body), ua: req.headers['user-agent'] }); } catch {} res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"ok":true}'); });
    return;
  }
  if (assetsBroken && url.pathname.startsWith('/assets/')) { res.writeHead(404, { 'content-type': 'text/plain' }); return res.end('no such asset'); }
  // T570: a card's story (core/board/server.mjs /api/story), from the state's `stories` (fixture/ideas.mjs writes them)
  if (url.pathname === '/api/story') { res.writeHead(200, { 'content-type': 'application/json' }); const id = url.searchParams.get('id') ?? ''; return res.end(JSON.stringify({ ok: true, id, lines: states[name].stories?.[id] ?? [] })); }
  if (url.pathname === '/api/card-chat') { res.writeHead(200, { 'content-type': 'application/json' }); const id = url.searchParams.get('id') ?? ''; return res.end(JSON.stringify({ ok: true, id, lines: chatLines[id] ?? [], history: chatHistory[id] ?? [] })); }
  // T539: a saved concept's file (core/board/server.mjs /api/knowledge): the ideas fixtures' three; `broken` can't be
  // read; any other isn't there
  if (url.pathname === '/api/knowledge') {
    const slug = url.searchParams.get('slug') ?? '', text = CONCEPTS[slug];
    if (slug === 'broken') { res.writeHead(500, { 'content-type': 'text/plain' }); return res.end('unreadable'); }
    if (!text) { res.writeHead(404, { 'content-type': 'text/plain' }); return res.end('no such concept'); }
    res.writeHead(200, { 'content-type': 'text/markdown; charset=utf-8' }); return res.end(text);
  }
  if (url.pathname === '/api/state') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(states[name])); }
  if (url.pathname === '/api/file') {
    const f = path.join(here, 'fixture', path.basename(url.searchParams.get('path') ?? ''));
    if (!fs.existsSync(f)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' });
    return fs.createReadStream(f).pipe(res);
  }
  if (url.pathname === '/__fixture/bells') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(bells)); }
  if (url.pathname === '/api/attachment') {
    const f = imageFile(scratch, url.searchParams.get('path') ?? '');
    if (!f) { res.writeHead(404); return res.end(); }
    // an SVG (T200) with the real server's headers: it runs and fetches nothing even opened in its own tab
    const svg = path.extname(f) === '.svg';
    const video = { '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm' }[path.extname(f)];
    if (video) {
      const size = fs.statSync(f).size, m = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? ''));
      if (!m) { res.writeHead(200, { 'content-type': video, 'content-length': size, 'accept-ranges': 'bytes' }); return fs.createReadStream(f).pipe(res); }
      const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2])), end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
      res.writeHead(206, { 'content-type': video, 'content-length': end - start + 1, 'content-range': `bytes ${start}-${end}/${size}`, 'accept-ranges': 'bytes' });
      return fs.createReadStream(f, { start, end }).pipe(res);
    }
    res.writeHead(200, { 'content-type': { '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml' }[path.extname(f)], 'x-content-type-options': 'nosniff', ...(svg ? { 'content-security-policy': SVG_CSP } : {}) });
    return fs.createReadStream(f).pipe(res);
  }
  if (url.pathname === '/api/upload' && req.method === 'POST') {
    const json = (code, v) => { res.writeHead(code, { 'content-type': 'application/json', connection: 'close' }); res.end(JSON.stringify(v)); };
    const type = String(req.headers['content-type'] ?? ''), recording = /^video\/(mp4|quicktime|webm)$/.test(type);
    if (!recording && !/^image\/(png|jpeg|webp|svg\+xml)$/.test(type)) { req.resume(); return json(400, { ok: false, error: 'images can be PNG, JPEG, WebP or SVG' }); }
    if (tooBig(Number(req.headers['content-length']), recording)) { req.resume(); return json(413, { ok: false, error: tooBig(Number(req.headers['content-length']), recording) }); }
    const most = recording ? RECORDING.bytes : IMAGE.bytes;
    const parts = []; let size = 0, over = false;
    req.on('data', d => { if (over) return; size += d.length; if (size > most) { over = true; json(413, { ok: false, error: `That ${recording ? 'recording' : 'image'} is over the most` }); req.destroy(); } else parts.push(d); });
    req.on('end', () => { if (over) return; const r = saveImage(scratch, Buffer.concat(parts), recording); json(r.error ? 400 : 200, r.error ? { ok: false, error: r.error } : { ok: true, image: r.image }); });
    return;
  }
  if (url.pathname.startsWith('/__fixture/') && req.method === 'POST') {
    let body = '';
    req.on('data', d => (body += d));
    req.on('end', () => {
      if (url.pathname === '/__fixture/version') for (const n of Object.keys(states)) { states[n] = { ...states[n], version: JSON.parse(body || '{}').version ?? 'next' }; push(n); }
      if (url.pathname === '/__fixture/fail-next') failNext = true;
      if (url.pathname === '/__fixture/assets') assetsBroken = !!JSON.parse(body || '{}').broken;
      if (url.pathname === '/__fixture/pair') { const pair = load('pair.json'), q = states['sample-app'].queue; states['sample-app'] = { ...states['sample-app'], queue: { ...q, decide: [...q.decide, ...pair.decide], look: [...q.look, ...pair.look] } }; push('sample-app'); }
      if (url.pathname === '/__fixture/withdraw') {
        const { id, why, repost } = JSON.parse(body || '{}'), st = states['sample-app'], q = st.queue, old = q.decide.find(d => d.id === id);
        const decide = q.decide.filter(d => d.id !== id).concat(old && repost ? [{ ...old, ...repost }] : []);
        states['sample-app'] = { ...st, queue: { ...q, decide }, pmLog: [{ at: new Date().toISOString(), text: `Withdrew ${id} (${old?.title ?? ''}): ${why}`, kind: 'other' }, ...(st.pmLog ?? [])].slice(0, 5) };
        push('sample-app');
      }
      if (url.pathname === '/__fixture/card-chat-delta') { const d = JSON.parse(body || '{}'); for (const [c] of clients) c.send(JSON.stringify({ type: 'card-chat-delta', id: d.id, text: d.text })); }
      // T538: the answer to a question's turn still waiting (as the asker's would land), on the project named
      if (url.pathname === '/__fixture/answer') {
        const { project, id, text } = JSON.parse(body || '{}'), st = states[project], at = new Date().toISOString();
        const give = t => (t.answer ? t : { ...t, answer: { at, text } });
        if (st) { states[project] = { ...st, questions: st.questions.map(q => (q.id !== id ? q : q.thread?.length ? { ...q, thread: q.thread.map((t, k) => (k === q.thread.length - 1 ? give(t) : t)) } : give(q))) }; push(project); }
      }
      // T809: a card's progress, as core/board/progress.mjs reads it: {"id", "stage": {stage, who, step, steps}, "start"?: true}
      // sets its stage and, with start, moves it from Queued into started (a member picked it up)
      if (url.pathname === '/__fixture/stage') {
        const { id, stage, start } = JSON.parse(body || '{}'), st = states['sample-app'], p = st.progress, todo = st.next.find(t => t.id === id);
        const started = start && todo ? [...p.started, { ...todo, at: new Date().toISOString() }] : p.started;
        states['sample-app'] = { ...st, next: start ? st.next.filter(t => t.id !== id) : st.next, progress: { ...p, started, stages: { ...p.stages, [id]: stage } } };
        push('sample-app');
      }
      if (url.pathname === '/__fixture/reset') { states['sample-app'] = moved(raw); push('sample-app'); for (const n of FIXTURES) { states[n] = loadFixture(n); push(n); } }
      if (url.pathname === '/__fixture/solo') for (const n of Object.keys(states)) { states[n] = { ...states[n], projects: states[n].projects.filter(p => p.name === n) }; push(n); }
      res.writeHead(204); res.end();
    });
    return;
  }
  if (url.pathname === '/api/action' && req.method === 'POST' && failNext) {
    failNext = false;
    req.resume();
    res.writeHead(503, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ ok: false, error: 'updating', state: states[name] }));
  }
  if (url.pathname === '/api/action' && req.method === 'POST') {
    let body = '';
    req.on('data', d => (body += d));
    req.on('end', () => {
      const error = act(name, JSON.parse(body));
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(error ? { ok: false, error, state: states[name] } : { ok: true, state: states[name] }));
      if (!error) push(name);
    });
    return;
  }
  const rel = path.normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, '');
  let f = path.join(dist, rel);
  if (!f.startsWith(dist) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(dist, 'index.html');
  res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});
server.on('upgrade', (req, socket) => {
  const url = new URL(req.url, 'http://localhost'), c = url.pathname === '/api/live' ? accept(req, socket) : null;
  if (!c) { socket.end('HTTP/1.1 400 Bad Request\r\n\r\n'); return; }
  clients.set(c, nameOf(url));
  c.onClose(() => clients.delete(c));
  c.send(JSON.stringify({ type: 'state', state: states[nameOf(url)] }));
});
// the pulse every few seconds, as the real server sends it (T173: the page takes a silent socket for a dead one); this
// stand-in has no live data, so it carries none (FIXTURE_PULSE_MS=0: no pulse); FIXTURE_LIVE names a JSON file of one
// (core/types.d.ts, Live), sent with its `at` stamped now (T348: a member's Claude status)
const pulseMs = Number(process.env.FIXTURE_PULSE_MS ?? 3000);
const liveOf = () => (process.env.FIXTURE_LIVE ? { ...JSON.parse(fs.readFileSync(process.env.FIXTURE_LIVE, 'utf8')), at: Math.round(Date.now() / 1000) } : null);
if (pulseMs > 0) setInterval(() => { for (const c of clients.keys()) c.send(JSON.stringify({ type: 'pulse', live: liveOf() })); }, pulseMs).unref();
server.listen(port, '127.0.0.1', () => console.log(`fixture board: http://localhost:${server.address().port}`));
