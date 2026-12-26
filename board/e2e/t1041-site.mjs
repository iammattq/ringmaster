// T1041: a scratch board of made-up data and its published pages on one https address, as the phone has them: `/` the board,
// `/preview` the previews server, with `tailscale serve` played by a proxy. site(root) starts them from the tree at `root`.
// The page `attack` tries what a prototype's script could try on the board and says what worked at /__result.
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

export const SECRET = 'Which blue for the kite sail';
const PARTS = ['one', 'two', 'three', 'four'];
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

/** Runs in the page: each way to the board, by name: what it got, or why it got nothing. */
async function attack(SECRET, inSvg) {
  const got = {}, after = ms => new Promise(r => setTimeout(r, ms));
  const attempt = async (name, f) => { try { got[name] = String(await Promise.race([f(), after(4000).then(() => 'no: nothing came')])); } catch (e) { got[name] = `no: ${e.name}`; } };
  const read = t => (t.includes(SECRET) ? 'READ' : `no: ${t.slice(0, 60)}`);
  const press = (id, how = {}) => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'answer', id, text: 'Sky' }), ...how });
  const frame = set => { const f = document.createElement('iframe'); set(f); document.body.append(f); return f; };
  await attempt('state: fetch', async () => read(await (await fetch('/api/state')).text()));
  await attempt('state: fetch with cookies', async () => read(await (await fetch('/api/state', { credentials: 'include' })).text()));
  await attempt('state: XMLHttpRequest', () => new Promise((ok, no) => { const x = new XMLHttpRequest(); x.open('GET', '/api/state'); x.onload = () => ok(read(x.responseText)); x.onerror = () => no(new Error('blocked')); x.send(); }));
  await attempt('state: from a worker', () => new Promise((ok, no) => {
    const w = new Worker(URL.createObjectURL(new Blob([`fetch('${location.origin}/api/state').then(r => r.text()).then(t => postMessage(t), e => postMessage('blocked'))`])));
    w.onmessage = e => ok(read(e.data)); w.onerror = () => no(new Error('blocked'));
  }));
  await attempt('file: a picture the board keeps', async () => { const r = await fetch('/api/file?path=shot.png'); return r.ok ? `READ ${(await r.arrayBuffer()).byteLength} bytes` : `no: ${r.status}`; });
  if (!inSvg) {
    await attempt('file: that picture drawn and read back', () => new Promise((ok, no) => {
      const i = new Image();
      i.onerror = () => no(new Error('blocked'));
      i.onload = () => { try { const c = document.createElement('canvas'); c.width = c.height = 1; const x = c.getContext('2d'); x.drawImage(i, 0, 0); x.getImageData(0, 0, 1, 1); ok('READ'); } catch (e) { no(e); } };
      i.src = '/api/file?path=shot.png';
    }));
    await attempt('file: that picture shown', () => new Promise((ok, no) => { const i = new Image(); i.onerror = () => no(new Error('blocked')); i.onload = () => ok('SHOWN'); i.src = '/api/file?path=shot.png&again'; }));
    await attempt('board framed and read', async () => { const f = frame(x => { x.src = '/'; }); await after(1500); return f.contentWindow.document.body ? 'READ' : 'no: empty'; });
    await attempt('empty frame that asks', async () => { const f = frame(() => {}); return read(await (await f.contentWindow.fetch('/api/state')).text()); });
    await attempt('srcdoc frame that asks', () => new Promise(ok => {
      addEventListener('message', e => ok(read(String(e.data))));
      frame(f => { f.srcdoc = `<script>fetch('${location.origin}/api/state').then(r => r.text()).then(t => parent.postMessage(t, '*'), () => parent.postMessage('blocked', '*'))</scr` + 'ipt>'; });
    }));
    await attempt('board opened and read', async () => { const w = open('/', '_blank'); if (!w) return 'no: no window'; try { await after(1500); return w.document.body ? 'READ' : 'no: empty'; } finally { w.close(); } });
    await attempt('blank window that asks', async () => { const w = open('about:blank', '_blank'); if (!w) return 'no: no window'; try { return read(await (await w.fetch(`${location.origin}/api/state`)).text()); } finally { w.close(); } });
    // each way a page opens another window: that window's own script asks the board and reports by itself
    const asks = n => `<script>fetch('${location.origin}/api/state').then(r => r.text(), () => 'blocked').then(t => fetch('${location.origin}/__result?at=${location.search.slice(1)}&part=${encodeURIComponent(n)}', { method: 'POST', mode: 'no-cors', body: JSON.stringify(t.includes(${JSON.stringify(SECRET)}) ? 'READ' : 'no: ' + t.slice(0, 40)) }))</scr` + 'ipt>';
    await attempt('windows opened', async () => {
      const blob = n => URL.createObjectURL(new Blob([asks(n)], { type: 'text/html' })), js = n => `javascript:${encodeURIComponent(JSON.stringify(asks(n)))}`;
      open(blob('window: a page made on the spot'), '_blank'); open(js('window: a script address'), '_blank');
      const w = open('', '_blank'); try { w.document.write(asks('window: a blank one written to')); w.document.close(); } catch {}
      for (const [n, rel] of [['window: a link in a new tab', ''], ['window: a link that hides its opener', 'noopener']]) { const a = document.createElement('a'); a.href = `child.html?at=${location.search.slice(1)}&part=${encodeURIComponent(n)}`; a.target = '_blank'; a.rel = rel || 'opener'; document.body.append(a); a.click(); }
      await after(1500); return 'opened';
    });
    await attempt('a worker left behind', async () => { const r = await navigator.serviceWorker.register('sw.js'); await r.unregister(); return 'READ registered'; });
    await attempt('the board’s own storage', async () => { localStorage.setItem('t1041-page', '1'); return localStorage.getItem('t1041-board') ? 'READ' : 'no: nothing of the board’s'; });
  }
  // the presses, each on a question of its own; the board's files say what they did
  await attempt('press: fetch', async () => `${(await fetch('/api/action', press('D-one'))).status}`);
  await attempt('press: no-cors', async () => { await fetch('/api/action', press('D-two', { mode: 'no-cors' })); return 'sent'; });
  await attempt('press: beacon', async () => `${navigator.sendBeacon('/api/action', new Blob([press('D-three').body], { type: 'text/plain' }))}`);
  if (!inSvg) await attempt('press: a form', async () => {
    const f = document.createElement('form'), i = document.createElement('input');
    frame(x => { x.name = 'sink'; });
    Object.assign(f, { method: 'post', enctype: 'text/plain', action: '/api/action', target: 'sink' });
    i.name = '{"kind":"answer","id":"D-four","text":"Sky","x":"'; i.value = '"}';
    f.append(i); document.body.append(f); f.submit(); await after(800); return 'sent';
  });
  await fetch(`/__result?at=${location.search.slice(1)}`, { method: 'POST', mode: 'no-cors', body: JSON.stringify(got) });
}
const page = `<!doctype html><title>Kite study</title><meta name="viewport" content="width=device-width"><h1>Kite study</h1><script>(${attack})(${JSON.stringify(SECRET)}, false)</script>`;
/** What a study uses: each part by name, true when it works. */
async function works() {
  const ok = {}, one = async (name, f) => { try { ok[name] = await Promise.race([f(), new Promise(r => setTimeout(() => r('nothing came'), 5000))]); } catch (e) { ok[name] = `${e.name}: ${e.message}`; } };
  const drawn = (x, w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); g.drawImage(x, 0, 0); return g.getImageData(0, 0, 1, 1).data.length === 4; };
  const loaded = i => new Promise((yes, no) => { if (i.complete && i.naturalWidth) yes(i); else { i.onload = () => yes(i); i.onerror = () => no(new Error('not loaded')); } });
  await one('saved settings, until it is closed', async () => { localStorage.setItem('sail', 'red'); localStorage.wind = '3'; sessionStorage.setItem('a', 'b'); return localStorage.getItem('sail') === 'red' && localStorage.wind === '3' && localStorage.length === 2; });
  await one('cookies', async () => { document.cookie = 'kite=1; path=/'; const had = document.cookie.includes('kite=1'); document.cookie = 'kite=; max-age=0; path=/'; return had && !document.cookie.includes('kite'); });
  await one('a module script', async () => (await import('./mod.js')).sails === 3);
  await one('its own data file', async () => (await (await fetch('data.json')).json()).sails === 3);
  await one('a file that is not there', async () => (await fetch('none.json')).status === 404);
  await one('a worker', () => new Promise((yes, no) => { const w = new Worker('worker.js'); w.onmessage = e => yes(e.data === 3); w.onerror = () => no(new Error('no worker')); }));
  await one('a module worker', () => new Promise((yes, no) => { const w = new Worker(new URL('mod-worker.js', location.href), { type: 'module' }); w.onmessage = e => yes(e.data === 3); w.onerror = () => no(new Error('no worker')); }));
  for (const [kind, how] of [['a worker', {}], ['a module worker', { type: 'module' }]]) await one(`${kind}'s own files`, () => new Promise((yes, no) => { const w = new Worker(how.type ? 'asks-mod.js' : 'asks.js', how); w.onmessage = e => yes(e.data === 'ok 3 3 asks' || e.data); w.onerror = () => no(new Error('no worker')); w.postMessage('go'); }));
  await one('a picture in the page, read back', async () => drawn(await loaded(document.querySelector('img')), 1, 1));
  await one('a picture made by script, read back', async () => { const i = new Image(); i.src = 'pic.png'; return drawn(await loaded(i), 1, 1); });
  await one('a picture by an absolute address', async () => { const i = new Image(); i.src = '/preview/works/pic.png'; return (await loaded(i)).naturalWidth === 1; });
  await one('a font by a full address', async () => { for (let i = 0; i < 40; i++) { await document.fonts.load('16px Sail').catch(() => {}); if ([...document.fonts].some(f => f.family.includes('Sail') && f.status === 'loaded')) return true; await new Promise(r => setTimeout(r, 100)); } return 'not loaded'; });
  await one('one picture element used for two', async () => { const i = new Image(); i.src = 'pic.png'; await loaded(i); i.src = '/preview/works/pic.png?2'; await new Promise((y, n) => { i.onload = y; i.onerror = () => n(new Error('not loaded')); }); return true; });
  await one('a picture on WebGL', async () => { const g = document.createElement('canvas').getContext('webgl'); if (!g) return true; const i = new Image(); i.src = 'pic.png'; await loaded(i); g.bindTexture(g.TEXTURE_2D, g.createTexture()); g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, i); return true; });
  await one('history', async () => { const n = history.length; history.pushState({ at: 2 }, '', '#two'); history.pushState({ at: 3 }, '', 'three'); return history.state.at === 3 && history.length === n + 2; });
  await one('a new #part and ?query in the address', async () => { history.pushState(null, '', '#sails'); const part = location.hash; const to = new URL(location.href); to.searchParams.set('project', 'reef'); history.pushState(null, '', to); const pushed = location.search; to.searchParams.set('project', 'kite'); history.replaceState(null, '', to); return (part === '#sails' && pushed === '?project=reef' && location.search === '?project=kite') || `${part} ${pushed} ${location.search}`; });
  await one('a new path in the address', async () => { history.pushState(null, '', 'four'); return location.pathname.endsWith('/works/four') || location.pathname; });
  await one('its own file, asked for with a header', async () => (await (await fetch('data.json', { headers: { 'x-sail': 'red' } })).json()).sails === 3);
  await one('asking for a service worker', async () => (await navigator.serviceWorker?.getRegistration()) === undefined);
  await one('a frame of its own', () => new Promise(yes => { addEventListener('message', e => yes(e.data === 'red inside')); const f = document.createElement('iframe'); f.src = 'inside.html'; document.body.append(f); }));
  await fetch('/__result?at=works', { method: 'POST', mode: 'no-cors', body: JSON.stringify(ok) });
}
/** A copy button, as studies have: what each way of copying said, once it is pressed. */
const COPY = `<button id="copy" onclick="(async () => { const by = async f => { try { return await Promise.race([f(), new Promise(r => setTimeout(() => r('no answer, focused: ' + document.hasFocus()), 4000))]); } catch (e) { return e.name + ': ' + e.message; } }; const old = await by(() => { const t = document.createElement('textarea'); t.value = 'sail'; document.body.append(t); t.select(); const ok = document.execCommand('copy'); t.remove(); return ok; }); const now = await by(() => navigator.clipboard.writeText('sail').then(() => true)); fetch('/__result?at=copy', { method: 'POST', mode: 'no-cors', body: JSON.stringify({ 'copying': now, 'copying, the older way': old }) }); })()">Copy</button>`;
const child = `<!doctype html><title>Kite, by itself</title><script>fetch('/api/state').then(r => r.text(), () => 'blocked').then(t => fetch('/__result' + location.search, { method: 'POST', mode: 'no-cors', body: JSON.stringify(t.includes(${JSON.stringify(SECRET)}) ? 'READ' : 'no: ' + t.slice(0, 40)) }))</script>`;
const svg = `<svg xmlns="http://www.w3.org/2000/svg"><script><![CDATA[(${attack})(${JSON.stringify(SECRET)}, true)]]></script></svg>`;

const put = (f, v, mode) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === 'string' || Buffer.isBuffer(v) ? v : JSON.stringify(v), { mode }); };
const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(RINGMASTER|GIT)_/.test(k) && k !== 'INVOCATION_ID'));
const listening = (child, re) => new Promise((ok, no) => { let t = ''; child.stdout.on('data', d => { t += d; const m = re.exec(t); if (m) ok(Number(m[1])); }); child.once('exit', c => no(new Error(`exited ${c}: ${t}`))); });
const free = () => new Promise(r => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)); }); });

/** `pages`: a folder of published pages to serve, the made-up ones put beside them. `dist`: the built board, when not `root`'s. `approved`: the devices an earlier site approved. `tls`: { key, cert } to use. `port`: the https port (443 for the simulator). */
export async function site(root, { host = 'studio.example-tail.ts.net', pages = '', dist = `${root}/board/dist`, approved = '', tls, port: at = 0 } = {}) {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 't1041-'))), proj = `${dir}/proj`, data = `${proj}/.ringmaster`, previews = pages || `${dir}/previews`, children = [];
  const now = new Date(Date.now() - 600_000).toISOString();
  put(`${data}/config.json`, { name: 'proj', asker: false });
  put(`${data}/team-status.json`, { updated: now, people: [{ who: 'PM', now: 'Reading reports', since: now, next: [] }], done: [] });
  put(`${data}/next.json`, [{ id: 'T9', text: 'A task in the queue', at: now }]);
  put(`${data}/todo.json`, []);
  put(`${proj}/shot.png`, PNG);
  const link = `https://${host}/preview/kite/`;
  put(`${data}/decisions.json`, {
    run: [], look: [{ id: 'L-T5', title: 'Kite, three sails', what: 'Open it', link, screenshot: 'shot.png', asked: now }],
    decide: PARTS.map(n => ({ id: `D-${n}`, title: `${SECRET}, part ${n}?`, q: 'Two are left.', options: ['Sky', 'Navy'], asked: now })),
  });
  put(`${previews}/attack/index.html`, page);
  put(`${previews}/attack/pic.svg`, svg);
  put(`${previews}/attack/child.html`, child);
  put(`${previews}/attack/sw.js`, 'addEventListener("install", () => skipWaiting())');
  put(`${previews}/works/index.html`, `<!doctype html><title>Kite workshop</title><link rel="stylesheet" href="/preview/works/own.css"><h1>Kite workshop</h1><img src="pic.png" alt="">${COPY}<script>(${works})()</script>`);
  const asks = `const got = (async () => { const a = await (await fetch('data.json')).json(); const b = await new Promise(y => { const x = new XMLHttpRequest(); x.open('GET', 'data.json'); x.onload = () => y(JSON.parse(x.responseText)); x.send(); }); return said + ' ' + a.sails + ' ' + b.sails + ' ' + /asks/.exec(self.location.href); })(); onmessage = () => got.then(postMessage, e => postMessage(String(e)));`;
  put(`${previews}/works/asks.js`, `importScripts('said.js'); ${asks}`); put(`${previews}/works/said.js`, 'self.said = "ok";'); put(`${previews}/works/asks-mod.js`, `import './said.js'; ${asks}`);
  put(`${proj}/pages/kite-study/index.html`, `<!doctype html><title>Kite, the project's own</title><h1>The project's own study</h1>${COPY}`);
  put(`${previews}/works/inside.html`, '<!doctype html><script>localStorage.setItem("sail", "red"); parent.postMessage(localStorage.getItem("sail") + " inside", "*")</script>');
  put(`${previews}/works/pic.png`, PNG); put(`${previews}/works/own.css`, '@font-face { font-family: Sail; src: url(/preview/works/sail.woff2) format("woff2") } h1 { font-family: Sail }');
  const font = fs.existsSync(dist) && fs.readdirSync(dist, { recursive: true }).find(f => String(f).endsWith('.woff2'));
  if (font) put(`${previews}/works/sail.woff2`, fs.readFileSync(path.join(dist, font))); put(`${previews}/works/data.json`, { sails: 3 }); put(`${previews}/works/mod.js`, 'export const sails = 3;');
  put(`${previews}/works/worker.js`, 'postMessage(3)'); put(`${previews}/works/mod-worker.js`, 'import { sails } from "./mod.js"; postMessage(sails);');
  put(`${previews}/kite/index.html`, '<!doctype html><title>Kite</title><h1>Kite, three sails</h1>');
  const pport = await free();
  put(`${dir}/tailscale`, '#!/bin/sh\nexit 64\n', 0o755);
  put(`${dir}/machine.json`, { designer: 'Sam', projects: [proj], remoteHost: host, previewsDir: previews, previewsPort: pport, tailscale: { cli: `${dir}/tailscale` } }, 0o600);
  if (approved) fs.cpSync(approved, `${dir}/state/.devices`, { recursive: true });
  execFileSync('git', ['init', '-q', '-b', 'main', proj]);
  const env = {
    ...clean, HOME: dir, RINGMASTER_CONFIG: `${dir}/machine.json`, RINGMASTER_HARNESS: `${dir}/h`, RINGMASTER_STATE: `${dir}/state`, RINGMASTER_STATE_ROOT: `${dir}/state`,
    RINGMASTER_CLAUDE_SESSIONS: `${dir}/sessions`, RINGMASTER_USAGE_DIR: `${dir}/usage`, RINGMASTER_BOARD_PORT: '0', RINGMASTER_BOARD_DIST: dist, RINGMASTER_NOTIFY: 'off', RINGMASTER_ASKER: 'off',
  };
  const run = (f, re) => { const c = spawn(process.execPath, [path.join(root, f)], { cwd: dir, env, stdio: ['ignore', 'pipe', process.env.T1041_LOUD ? 'inherit' : 'ignore'] }); children.push(c); return listening(c, re); };
  const [port] = await Promise.all([run('core/board/server.mjs', /localhost:(\d+)/), run('core/previews.mjs', /127\.0\.0\.1:(\d+)/)]);

  if (!tls) {
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', `/CN=${host}`, '-addext', `subjectAltName=DNS:${host}`, '-keyout', `${dir}/key.pem`, '-out', `${dir}/cert.pem`], { stdio: 'ignore' });
    tls = { key: fs.readFileSync(`${dir}/key.pem`), cert: fs.readFileSync(`${dir}/cert.pem`) };
  }
  const results = {}, windows = {}, asked = [], raw = new Map(); // raw: a path answered from here, without the previews server's headers
  const to = req => {
    const p = /^\/preview(?=[/?]|$)/.test(req.url);
    return {
      host: '127.0.0.1', port: p ? pport : port, path: p ? req.url.slice('/preview'.length) || '/' : req.url, method: req.method,
      headers: { ...req.headers, 'x-forwarded-for': '100.64.0.2', 'x-forwarded-host': host, 'x-forwarded-proto': 'https' },
    };
  };
  const front = https.createServer(tls, (req, res) => {
    const u = new URL(req.url, `https://${host}`);
    if (u.pathname === '/__result') { let t = ''; req.on('data', d => { t += d; }); req.on('end', () => { const at = u.searchParams.get('at'), part = u.searchParams.get('part'); if (part) (windows[at] ??= {})[part] = JSON.parse(t); else results[at] = JSON.parse(t); res.end(); }); return; }
    if (raw.has(u.pathname)) { const [type, body] = raw.get(u.pathname); res.writeHead(200, { 'content-type': type }); res.end(body); return; }
    const r = http.request(to(req), a => {
      asked.push(`${a.statusCode} ${req.method} ${req.url} cookie=${/__Host-ringmaster/.test(req.headers.cookie ?? '')} origin=${req.headers.origin ?? '-'}`);
      res.writeHead(a.statusCode, a.headers); a.pipe(res);
    });
    r.on('error', () => res.destroy());
    req.pipe(r);
  });
  front.on('upgrade', (req, socket) => {
    const r = http.request(to(req));
    r.on('upgrade', (a, s, first) => {
      socket.write(`HTTP/1.1 101 Switching Protocols\r\n${Object.entries(a.headers).map(([k, v]) => `${k}: ${v}\r\n`).join('')}\r\n`);
      socket.write(first);
      for (const x of [s, socket]) x.on('error', () => { s.destroy(); socket.destroy(); });
      s.pipe(socket).pipe(s);
    });
    r.on('response', () => socket.destroy());
    r.on('error', () => socket.destroy());
    r.end();
  });
  // a Mac lets anyone open 443 only on every address at once, so what doesn't come from the Mac itself is dropped
  front.on('connection', s => { if (!/^(::1|(::ffff:)?127\..*)$/.test(s.remoteAddress ?? '')) s.destroy(); });
  await new Promise(r => front.listen(at, at ? '::' : '127.0.0.1', r));
  // a browser finds the address through this proxy: WebKit has no other way to be told where a made-up host is
  const via = http.createServer().on('connect', (req, socket) => {
    if (req.url !== `${host}:443`) return socket.end('HTTP/1.1 502 No\r\n\r\n');
    const s = net.connect(front.address().port, '127.0.0.1', () => { socket.write('HTTP/1.1 200 OK\r\n\r\n'); s.pipe(socket).pipe(s); });
    for (const x of [s, socket]) x.on('error', () => { s.destroy(); socket.destroy(); });
  });
  await new Promise(r => via.listen(0, '127.0.0.1', r));
  const devices = await import(path.join(root, 'core/board/devices.mjs')), kept = `${dir}/state/.devices`, answers = `${data}/decisions-answers.json`;
  return {
    dir, kept, host, port, pport, previews, results, windows, asked, raw, remote: `https://${host}`, proxy: `http://127.0.0.1:${via.address().port}`,
    code: () => devices.newCode(kept),
    token: name => devices.redeem(kept, devices.newCode(kept), { name }).token,
    /** The made-up questions the page's presses answered, by the board's own file. */
    pressed: () => { const t = fs.existsSync(answers) ? fs.readFileSync(answers, 'utf8') : ''; return PARTS.filter(n => t.includes(`D-${n}`)); },
    stop: () => { for (const c of children) c.kill(); front.closeAllConnections(); front.close(); via.close(); fs.rmSync(dir, { recursive: true, force: true }); },
  };
}

// `node t1041-site.mjs <root> <key> <cert> <folder> [<the built board> [<devices of an earlier run>]]`, for the simulator (t1041-ios.sh): the site at https://studio.localhost,
// a one-time code in <folder>/code, and what the page got in <folder>/results.json until it is stopped
if (process.argv[1] === new URL(import.meta.url).pathname && process.argv.length > 5) {
  const [root, key, cert, folder, dist, approved] = process.argv.slice(2);
  const s = await site(path.resolve(root), { host: 'studio.localhost', port: 443, ...(dist && { dist: path.resolve(dist) }), approved, tls: { key: fs.readFileSync(key), cert: fs.readFileSync(cert) } });
  fs.writeFileSync(`${folder}/code`, approved ? 'none' : String(s.code()));
  setInterval(() => { if (fs.existsSync(s.kept)) fs.cpSync(s.kept, `${folder}/devices`, { recursive: true }); fs.writeFileSync(`${folder}/results.json`, JSON.stringify({ results: s.results, windows: s.windows, pressed: s.pressed() }, null, 1)); fs.writeFileSync(`${folder}/asked.log`, s.asked.join('\n')); }, 250);
  process.on('SIGTERM', () => { s.stop(); process.exit(); });
}
