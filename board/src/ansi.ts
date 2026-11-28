// A hidden member's screen (T289: Watch) as `tmux capture-pane -p -e` gives it: text with ANSI SGR escapes (colours,
// bold, dim, italic, underline, inverse). Split into lines of styled runs; every other escape is dropped. Colours are
// CSS colours; the 16 named ones are xterm's.

export type Style = { fg?: string; bg?: string; bold?: boolean; dim?: boolean; italic?: boolean; underline?: boolean; inverse?: boolean };
export type Run = { text: string; style: Style };

const BASE = ['#000000', '#cd3131', '#0dbc79', '#e5e510', '#2472c8', '#bc3fbc', '#11a8cd', '#e5e5e5',
  '#666666', '#f14c4c', '#23d18b', '#f5f543', '#3b8eea', '#d670d6', '#29b8db', '#ffffff'];

/** xterm's 256 colours: the 16, a 6×6×6 cube, then 24 greys. */
export function color256(n: number): string | undefined {
  if (!Number.isInteger(n) || n < 0 || n > 255) return undefined;
  if (n < 16) return BASE[n];
  if (n >= 232) { const v = 8 + (n - 232) * 10; return rgb(v, v, v); }
  const i = n - 16, step = (c: number) => (c === 0 ? 0 : 55 + c * 40);
  return rgb(step(Math.floor(i / 36)), step(Math.floor(i / 6) % 6), step(i % 6));
}
const rgb = (r: number, g: number, b: number) => `#${[r, g, b].map(x => Math.max(0, Math.min(255, x)).toString(16).padStart(2, '0')).join('')}`;

/** One SGR's parameters applied to a style (a new object). */
export function applySgr(style: Style, params: number[]): Style {
  const s: Style = { ...style };
  const p = params.length ? params : [0];
  for (let i = 0; i < p.length; i++) {
    const n = p[i]!;
    if (n === 0) { for (const k of Object.keys(s)) delete s[k as keyof Style]; }
    else if (n === 1) s.bold = true;
    else if (n === 2) s.dim = true;
    else if (n === 3) s.italic = true;
    else if (n === 4) s.underline = true;
    else if (n === 7) s.inverse = true;
    else if (n === 22) { delete s.bold; delete s.dim; }
    else if (n === 23) delete s.italic;
    else if (n === 24) delete s.underline;
    else if (n === 27) delete s.inverse;
    else if (n >= 30 && n <= 37) s.fg = BASE[n - 30];
    else if (n >= 90 && n <= 97) s.fg = BASE[n - 90 + 8];
    else if (n >= 40 && n <= 47) s.bg = BASE[n - 40];
    else if (n >= 100 && n <= 107) s.bg = BASE[n - 100 + 8];
    else if (n === 39) delete s.fg;
    else if (n === 49) delete s.bg;
    else if (n === 38 || n === 48) {
      const key = n === 38 ? 'fg' : 'bg';
      let c: string | undefined;
      if (p[i + 1] === 5) { c = color256(p[i + 2]!); i += 2; }
      else if (p[i + 1] === 2) { c = rgb(p[i + 2] ?? 0, p[i + 3] ?? 0, p[i + 4] ?? 0); i += 4; }
      if (c) s[key] = c;
    }
  }
  return s;
}

// an SGR (CSI … m), any other CSI, an OSC (to BEL or ST), a charset choice (ESC ( B), or a two-character escape
const ESC = /\x1b\[([0-9;:]*)m|\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[()*+][ -~]|\x1b[@-Z\\-_]/g;

/** The screen's lines, each a list of styled runs (a style carries across lines, as on the terminal). */
export function parseAnsi(text: string): Run[][] {
  const lines: Run[][] = [];
  let style: Style = {};
  for (const raw of text.replace(/\r/g, '').split('\n')) {
    const runs: Run[] = [];
    let at = 0;
    const push = (t: string) => {
      if (!t) return;
      const last = runs[runs.length - 1];
      if (last && last.style === style) last.text += t; else runs.push({ text: t, style });
    };
    for (const m of raw.matchAll(ESC)) {
      push(raw.slice(at, m.index));
      at = m.index! + m[0].length;
      if (m[1] !== undefined) style = applySgr(style, m[1] ? m[1].split(/[;:]/).map(x => (x === '' ? 0 : Number(x))) : []);
    }
    push(raw.slice(at));
    lines.push(runs);
  }
  return lines;
}

/** A run's CSS: inverse swaps its colours (an unset one takes the screen's own, `fg`/`bg`). */
export function cssOf(s: Style, screen: { fg: string; bg: string }): Record<string, string> {
  const fg = s.inverse ? s.bg ?? screen.bg : s.fg;
  const bg = s.inverse ? s.fg ?? screen.fg : s.bg;
  const css: Record<string, string> = {};
  if (fg) css.color = fg;
  if (bg) css.backgroundColor = bg;
  if (s.bold) css.fontWeight = '700';
  if (s.dim) css.opacity = '0.6';
  if (s.italic) css.fontStyle = 'italic';
  if (s.underline) css.textDecoration = 'underline';
  return css;
}
