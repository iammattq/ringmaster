// The setup's plain steps (T256): NO_COLOR, TERM=dumb, a pipe, or under 80 x 24. The same flow (flow.mjs) on the
// same pages, printed as lines instead of drawn: each row once it settles, what a page says once, its questions as
// prompts read a line at a time ([y/N], r to check again). Nothing moves and nothing is redrawn.
import { createInterface } from 'node:readline';

const MARK = { ok: 'ok', warn: 'warn', need: 'need', fail: 'fail', skip: 'skip' };

/** A `pages()` stand-in that prints to `out` and reads answers from `input`. */
export function plainPages({ input = process.stdin, output = process.stdout, now = () => performance.now() } = {}) {
  const rl = createInterface({ input, terminal: false });
  const lines = [], waiters = [];
  let closed = false;
  rl.on('line', l => { const w = waiters.shift(); if (w) w(l); else lines.push(l); });
  rl.on('close', () => { closed = true; while (waiters.length) waiters.shift()(null); });
  // input that closed before the question (</dev/null, a script) answers it as closed, never waits for ever
  const next = () => new Promise(res => { if (lines.length) res(lines.shift()); else if (closed) res(null); else waiters.push(res); });
  const print = s => output.write(`${s}\n`);
  let page = {}, said = new Map(), quitting = null, closing = false;
  const flush = () => {
    if (closing) return;
    const width = Math.max(24, ...(page.rows ?? []).filter(r => r.label).map(r => r.label.length + 2));
    let head = null;
    const under = () => { if (head && !said.has(`head:${head}`)) { said.set(`head:${head}`, 1); print(''); print(`  ${head}`); } };
    (page.rows ?? []).forEach((r, i) => {
      if (r.gap) return;
      if (r.head) { head = r.head; return; }
      if (r.text != null) { if (!said.has(`text${i}`)) { said.set(`text${i}`, 1); under(); print(`        ${r.text}`); } return; }
      const key = `row:${r.label}`;
      const settled = MARK[r.state] ? `${r.state}:${r.found ?? ''}` : r.state === 'run' && r.since != null ? 'run' : '';
      if (!settled || said.get(key) === settled) return;
      said.set(key, settled);
      // a group's name (the doctor's, T277): said once, before its first row
      under();
      print(r.state === 'run' ? `  ..    ${r.label}` : `  ${MARK[r.state].padEnd(6)}${r.label.padEnd(width)}${r.found ?? ''}`);
    });
    (page.lines ?? []).forEach((l, i) => {
      if (l.field != null || !l.text || said.get(`line${i}`) === l.text) return;
      said.set(`line${i}`, l.text);
      print(`  ${l.mark ? `${l.mark} ` : ''}${l.text}`);
    });
    (page.log ?? []).forEach((l, i) => { if (!said.has(`log${i}`)) { said.set(`log${i}`, 1); print(`        ${l}`); } });
    const body = (page.body ?? []).filter(b => b.kind !== 'ask');
    const text = JSON.stringify(body);
    if (body.length && said.get('body') !== text) {
      said.set('body', text);
      for (const b of body) {
        if (b.kind === 'gap') continue;
        if (b.kind === 'cmd') print(`        ${b.text}${b.note ? `    (${b.note})` : ''}`);
        else if (b.kind === 'next') print(`  ${b.text} ${b.cmd}`);
        else print(`        ${b.text}`);
      }
    }
  };
  /** A key, as a line: the first letter, or enter for an empty line; q quits unless it's one of `keys`. */
  const key = async keys => {
    const ask = (page.body ?? []).find(b => b.kind === 'ask');
    const prompt = keys.includes('y') ? `        ${ask ? ask.text.split('  ')[0] : 'Go on?'} [y/N] ` : `        ${keyHelp(keys, page.keys)} `;
    for (;;) {
      output.write(prompt);
      const l = await next();
      if (l == null) { output.write('\n'); quitting?.(); return keys.includes('n') ? 'n' : keys[0]; } // input closed: the safe answer
      const k = l.trim().toLowerCase().slice(0, 1) || (keys.includes('n') ? 'n' : 'enter');
      if (keys.includes(k)) return k;
      if (k === 'q') { quitting?.(); return keys[0]; }
    }
  };
  return {
    get page() { return page; },
    show(p) {
      page = { ...p, shownAt: now() }; said = new Map();
      print('');
      print(`${p.title ?? ''}${p.step ? `  (${p.step})` : ''}`);
      flush();
      return page;
    },
    update: flush,
    key,
    async line(value) {
      output.write(`        [${value}] `);
      const l = await next();
      if (l == null) { quitting?.(); return { key: 'esc', value }; }
      return { key: 'enter', value: l.trim() || value };
    },
    onQuit(fn) { const was = quitting; quitting = fn; return was; },
    /** From here on (the done page, T283), a page prints its title and its prompt only: its words come once, last,
     *  in the closing lines main prints as the setup ends, as they do after the full screen goes. */
    closing() { closing = true; },
    redraw() {},
    stop() { rl.close(); },
    now,
  };
}

/** The page's own key line for a non-y/n question ("r check again · q quit"), else the keys themselves. */
const keyHelp = (keys, help) => (help ? `${help}:` : `${keys.join('/')}:`);
