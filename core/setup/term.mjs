// The setup's terminal (T256): the full screen it draws on and how it gives the terminal back. Raw ANSI only. Every
// frame goes out as one write inside synchronized output (mode 2026: the terminal shows it whole or not yet, so no
// tearing), and only the cells that changed since the last frame are written. The terminal is restored on every way
// out: a normal end, Ctrl-C (raw mode delivers it as a byte), a signal, a crash.

const ESC = '\x1b[';

/** RINGMASTER_SLOW=<n> runs every motion n times slower, for recordings only (vhs captures few frames a second; the
 * recording is sped back up after). `clock()` is the setup's time in ms, `later(ms)` waits that much of it. */
export const SLOW = Math.max(1, Number(process.env.RINGMASTER_SLOW) || 1);
export const clock = () => performance.now() / SLOW;
export const later = ms => new Promise(r => setTimeout(r, Math.max(1, ms * SLOW)));

/** How this terminal can draw: its colour depth and whether it draws Unicode 16's block octants. */
export function capabilities(env = process.env, out = process.stdout) {
  const cols = out.columns ?? 0, rows = out.rows ?? 0;
  const term = env.TERM ?? '';
  const plain = !!env.NO_COLOR || term === 'dumb' || !out.isTTY || cols < 80 || rows < 24;
  const truecolor = /^(truecolor|24bit)$/i.test(env.COLORTERM ?? '') || /ghostty|kitty|wezterm|alacritty|foot/.test(term);
  // ghostty draws the octants itself (its sprite font), so no font has to have them; elsewhere braille is the safe
  // grid. GHOSTTY_RESOURCES_DIR survives into tmux, where TERM no longer says ghostty.
  const ghostty = /ghostty/.test(term) || env.TERM_PROGRAM === 'ghostty' || !!env.GHOSTTY_RESOURCES_DIR;
  const glyphs = /^(braille|octant|half)$/.test(env.RINGMASTER_GLYPHS ?? '') ? env.RINGMASTER_GLYPHS : ghostty ? 'octant' : 'braille';
  return { cols, rows, plain, colour: plain ? 'none' : truecolor ? 'truecolor' : '256', glyphs };
}

/** An RGB colour as the nearest of the 256-colour palette's cube and grey ramp. */
export function to256([r, g, b]) {
  const steps = [0, 95, 135, 175, 215, 255];
  const near = v => steps.reduce((bi, s, i) => (Math.abs(s - v) < Math.abs(steps[bi] - v) ? i : bi), 0);
  const ci = [near(r), near(g), near(b)], cube = ci.map(i => steps[i]);
  const gi = Math.max(0, Math.min(23, Math.round(((r + g + b) / 3 - 8) / 10))), gv = 8 + 10 * gi;
  const d = c => (c[0] - r) ** 2 + (c[1] - g) ** 2 + (c[2] - b) ** 2;
  return d([gv, gv, gv]) < d(cube) ? 232 + gi : 16 + 36 * ci[0] + 6 * ci[1] + ci[2];
}

function sgr(fg, bg, colour) {
  if (colour === 'none') return `${ESC}0m`;
  const c = (rgb, base) => (!rgb ? `${base + 9}` : colour === 'truecolor' ? `${base + 8};2;${rgb[0]};${rgb[1]};${rgb[2]}` : `${base + 8};5;${to256(rgb)}`);
  return `${ESC}0;${c(fg, 30)};${c(bg, 40)}m`;
}

const key = c => `${c.ch}|${c.fg ?? ''}|${c.bg ?? ''}|${c.bold ? 1 : 0}`;

/**
 * The bytes that turn the screen from `prev` cells to `next` (both cols x rows, `{ ch, fg, bg, bold }`): only the
 * changed cells, the cursor moved only across a gap, the colour set only when it changes. `prev` null: everything.
 */
export function diff(prev, next, cols, colour) {
  let s = '', at = -1, style = '';
  for (let i = 0; i < next.length; i++) {
    const c = next[i];
    if (prev && key(prev[i]) === key(c)) continue;
    if (at !== i) s += `${ESC}${Math.floor(i / cols) + 1};${(i % cols) + 1}H`;
    const st = sgr(c.fg, c.bg, colour) + (c.bold ? `${ESC}1m` : '');
    if (st !== style) { s += st; style = st; }
    s += c.ch;
    at = i + 1;
    if (at % cols === 0) at = -1; // never trust the cursor after the last column (pending wrap)
  }
  return s;
}

/**
 * Takes the terminal: the alternate screen, the cursor hidden, raw input. `onKey(bytes)` gets every key; Ctrl-C
 * restores the terminal and exits 130. Returns { write, frame(bytes), restore, background() }.
 */
export function open({ input = process.stdin, output = process.stdout, onKey = () => {} } = {}) {
  let restored = false, pending = null;
  const write = s => output.write(s);
  const restore = () => {
    if (restored) return;
    restored = true;
    write(`${ESC}?2026l${ESC}0m${ESC}?25h${ESC}?1049l`);
    if (input.isTTY) input.setRawMode(false);
    input.pause();
    input.removeListener('data', onData);
    for (const [sig, fn] of handlers) process.removeListener(sig, fn);
  };
  const quit = code => { restore(); process.exit(code); };
  // A reply to the background query (OSC 11) is never a key, whenever it comes: in time, late (after the wait gave
  // up), or split across reads. Complete replies are taken out; an unfinished one is held for the next read.
  let held = '';
  function onData(buf) {
    let s = held + buf.toString('latin1');
    held = '';
    s = s.replace(/\x1b\]11;([^\x07\x1b]*)(?:\x07|\x1b\\)/g, (_, body) => {
      const m = body.match(/^rgb:([0-9a-f]+)\/([0-9a-f]+)\/([0-9a-f]+)$/i);
      if (m && pending) {
        const v = h => Math.round((parseInt(h, 16) / (16 ** h.length - 1)) * 255);
        pending([v(m[1]), v(m[2]), v(m[3])]); pending = null;
      }
      return '';
    });
    // (a lone Esc at the end is held only while the query waits: otherwise it's the Esc key, and it skips)
    let at = s.lastIndexOf('\x1b]');
    if (at < 0 && pending && s.endsWith('\x1b')) at = s.length - 1;
    if (at >= 0 && s.length - at < 64) { held = s.slice(at); s = s.slice(0, at); }
    if (s) handle(s);
  }
  function handle(s) {
    if (s.includes('\x03')) quit(130);
    onKey(s);
  }
  const handlers = [
    ['SIGINT', () => quit(130)], ['SIGTERM', () => quit(143)], ['SIGHUP', () => quit(129)],
    ['exit', restore], ['uncaughtException', e => { restore(); console.error(e); process.exit(1); }],
  ];
  for (const [sig, fn] of handlers) process.on(sig, fn);
  if (input.isTTY) input.setRawMode(true);
  input.resume();
  input.on('data', onData);
  write(`${ESC}?1049h${ESC}?25l${ESC}2J`);
  return {
    write,
    restore,
    /** Sends every key from now on to `fn` (the intro hands the keys on to the steps). */
    keys: fn => { onKey = fn; },
    /** One frame, shown whole (synchronized output). */
    frame: bytes => { if (bytes) write(`${ESC}?2026h${bytes}${ESC}?2026l`); },
    /** The terminal's background colour (OSC 11), or `fallback` if it doesn't answer within `ms`. */
    background: (fallback, ms = 120) => new Promise(res => {
      const t = setTimeout(() => { pending = null; res(fallback); }, ms);
      pending = rgb => { clearTimeout(t); res(rgb); };
      write('\x1b]11;?\x1b\\');
    }),
  };
}
