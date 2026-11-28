// T256: the setup's logo and its launch: the word mark is the board's, the write-on inks the R first, the frames end
// on the whole logo, the octant table, the diff-only redraw, the fallbacks, and the terminal given back.
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { WORDMARK_D } from '../core/setup/wordmark.mjs';
import { inkTimes } from '../core/setup/ink.mjs';
import { BEATS, CREAM, frame, scene } from '../core/setup/logo.mjs';
import { encode, octant } from '../core/setup/cells.mjs';
import { capabilities, diff, open, to256 } from '../core/setup/term.mjs';
import { compose, TAGLINE } from '../core/setup/intro.mjs';

describe('the word mark', () => {
  it('is the board header’s own path', () => {
    const tsx = readFileSync(new URL('../board/src/ly1/Wordmark.tsx', import.meta.url), 'utf8');
    expect(tsx).toContain(`const D = '${WORDMARK_D}';`);
  });

  it('writes on from the R’s hook to the end of the word', () => {
    const { t, w, mask } = inkTimes();
    let first = -1, last = -1, min = Infinity, max = -Infinity;
    for (let i = 0; i < t.length; i++) {
      if (!mask[i]) { expect(t[i]).toBe(Infinity); continue; }
      if (t[i] < min) { min = t[i]; first = i; }
      if (t[i] > max) { max = t[i]; last = i; }
    }
    expect(min).toBe(0);
    expect(max).toBe(1);
    expect(first % w).toBeLessThan(20); // the R's hook, at the far left
    expect(last % w).toBeGreaterThan(400); // the end is in the word's right half
  });
});

describe('the launch', () => {
  const sc = scene(120, 36);

  it('starts empty and ends on the whole logo', () => {
    const start = frame(sc, 0);
    expect(start.ink.reduce((a: number, b: number) => a + b, 0)).toBeLessThan(5);
    const end = frame(sc, BEATS.end + 1);
    const { x, y, w, h, cov } = sc.word;
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      if (cov[j * w + i] > 0.5) expect(end.ink[(y + j) * sc.dw + x + i]).toBeGreaterThan(0.5);
    }
    // at rest it is the board's cream throughout: the pen's heat gone, the sheen past
    for (let i = 0; i < end.ink.length; i++) if (end.ink[i] > 0.5) {
      for (let k = 0; k < 3; k++) expect(Math.abs(end.rgb[i * 3 + k] - CREAM[k])).toBeLessThan(3);
    }
  });

  it("opens as the board's launch loop: a line rides in out of a tunnel, loops up into the big ring, then flies up", () => {
    const extent = (f: any) => {
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (let i = 0; i < f.ink.length; i++) if (f.ink[i] > 0.5) {
        const x = i % sc.dw, y = (i - x) / sc.dw;
        x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      }
      return { x0, x1, w: x1 - x0, h: y1 - y0, top: y0, bottom: y1 };
    };
    const { cx, cy, r } = sc.big;
    // early: a straight run along the ring's foot, coming in from the left, not yet round the loop
    const early = extent(frame(sc, BEATS.ring[0] + 0.3));
    expect(early.x0).toBeLessThan(cx - r * 1.5);
    expect(early.top).toBeGreaterThan(cy);
    expect(early.bottom).toBeLessThanOrEqual(Math.ceil(cy + r * 1.2));
    // it never goes past the ring's right side, and never into a tunnel's mouth edge-on
    for (const t of [0.3, 0.6, 0.9, 1.2]) expect(extent(frame(sc, t)).x1).toBeLessThanOrEqual(Math.ceil(cx + r * 1.2));
    // at the hold, it fills the ring exactly: big, centre stage, round, its gap at the crown
    const held = frame(sc, BEATS.ring[1] + 0.1), facing = extent(held);
    expect(facing.h).toBeGreaterThan(sc.dh * 0.6);
    expect(Math.abs(facing.w - facing.h)).toBeLessThan(facing.h * 0.1);
    expect(held.ink[Math.round(cy - r) * sc.dw + Math.round(cx)]).toBeLessThan(0.5);
    expect(held.ink[Math.round(cy + r) * sc.dw + Math.round(cx)]).toBeGreaterThan(0.5);
    // all three dashes the board's cream at the hold: the foot's no dimmer than the crown's
    for (let i = 0; i < held.ink.length; i++) if (held.ink[i] > 0.5) {
      for (let k = 0; k < 3; k++) expect(Math.abs(held.rgb[i * 3 + k] - CREAM[k])).toBeLessThan(3);
    }
    const ring = frame(sc, BEATS.fly[1] + 0.6);
    expect(extent(ring).top).toBeLessThan(sc.ring.cy); // up in its place above the word
  });

  it('lights the stage with a still, warm pool, brightest at its centre', () => {
    const { light } = frame(sc, BEATS.end + 1);
    const centre = light[Math.floor(sc.rows / 2) * sc.cols + sc.cols / 2];
    expect(centre).toBeGreaterThan(0.3);
    expect(light[0]).toBeLessThan(0.05);
    for (const v of light) expect(v * 32).toBe(Math.round(v * 32)); // quantised: a still pool rewrites nothing
    expect(frame(sc, BEATS.end + 1).light).toEqual(frame(sc, BEATS.end + 5).light);
  });

  it('fits 80 x 24 with the tagline inside the screen', () => {
    const small = scene(80, 24);
    expect(small.word.x).toBeGreaterThanOrEqual(0);
    expect(small.word.x + small.word.w).toBeLessThanOrEqual(small.dw);
    expect(small.taglineRow).toBeLessThan(23);
    const cells = compose(small, BEATS.end + 1, 'braille', [18, 18, 18], '');
    const row = cells.slice(Math.round(small.taglineRow) * 80, Math.round(small.taglineRow) * 80 + 80).map((c: any) => c.ch).join('');
    expect(row.trim()).toBe(TAGLINE);
  });

  it('draws in braille, octants or half blocks', () => {
    const f = frame(sc, BEATS.end + 1);
    for (const kind of ['braille', 'octant', 'half']) {
      const chars = new Set(encode(kind, sc, f, [18, 18, 18]).map((c: any) => c.ch));
      expect(chars.size).toBeGreaterThan(kind === 'half' ? 2 : 20);
    }
  });
});

describe('octants', () => {
  it('maps all 256 patterns to distinct characters, the older blocks where Unicode 16 left them out', () => {
    const all = Array.from({ length: 256 }, (_, b) => octant(b));
    expect(new Set(all).size).toBe(256);
    expect(octant(0)).toBe(' ');
    expect(octant(255)).toBe('█');
    expect(octant(15)).toBe('▀');
    expect(octant(85)).toBe('▌');
    expect(octant(4).codePointAt(0)).toBe(0x1cd00); // BLOCK OCTANT-3
    expect(octant(254).codePointAt(0)).toBe(0x1cde5); // BLOCK OCTANT-2345678
  });
});

describe('the terminal', () => {
  const tty = (columns: number, rows: number) => ({ columns, rows, isTTY: true }) as any;

  it('picks colour and glyphs from the terminal, and a plain still when it must', () => {
    expect(capabilities({ TERM: 'xterm-ghostty' }, tty(120, 36))).toMatchObject({ plain: false, colour: 'truecolor', glyphs: 'octant' });
    expect(capabilities({ TERM: 'xterm-256color' }, tty(120, 36))).toMatchObject({ colour: '256', glyphs: 'braille' });
    expect(capabilities({ TERM: 'tmux-256color', COLORTERM: 'truecolor', GHOSTTY_RESOURCES_DIR: '/x' }, tty(120, 36))).toMatchObject({ colour: 'truecolor', glyphs: 'octant' });
    expect(capabilities({ TERM: 'xterm-ghostty', NO_COLOR: '1' }, tty(120, 36)).plain).toBe(true);
    expect(capabilities({ TERM: 'dumb' }, tty(120, 36)).plain).toBe(true);
    expect(capabilities({ TERM: 'xterm-ghostty' }, tty(79, 24)).plain).toBe(true);
    expect(capabilities({ TERM: 'xterm-ghostty' }, tty(80, 23)).plain).toBe(true);
    expect(capabilities({ TERM: 'xterm-ghostty', RINGMASTER_GLYPHS: 'half' }, tty(80, 24)).glyphs).toBe('half');
  });

  it('maps colours to the 256 palette', () => {
    expect(to256([255, 0, 0])).toBe(196);
    expect(to256([0, 0, 0])).toBe(16);
    expect(to256([18, 18, 18])).toBe(233);
  });

  it('redraws only the cells that changed', () => {
    const blank = () => Array.from({ length: 20 }, () => ({ ch: ' ', fg: null, bg: null }));
    const a = blank(), b = blank();
    expect(diff(a, b, 10, 'truecolor')).toBe('');
    b[13] = { ch: 'x', fg: [1, 2, 3], bg: null };
    expect(diff(a, b, 10, 'truecolor')).toBe('\x1b[2;4H\x1b[0;38;2;1;2;3;49mx');
    expect(diff(null, b, 10, 'none').length).toBeGreaterThan(20); // a first frame writes every cell
  });

  it('gives the terminal back on Ctrl-C, and on restore', () => {
    const input: any = Object.assign(new EventEmitter(), { isTTY: true, setRawMode: vi.fn(), resume: vi.fn(), pause: vi.fn() });
    let out = '';
    const output: any = { write: (s: string) => { out += s; } };
    const exit = vi.spyOn(process, 'exit').mockImplementation((() => {}) as any);
    open({ input, output });
    expect(out).toContain('\x1b[?1049h');
    expect(out).toContain('\x1b[?25l');
    input.emit('data', Buffer.from('\x03'));
    expect(out).toContain('\x1b[?25h');
    expect(out).toContain('\x1b[?1049l');
    expect(input.setRawMode).toHaveBeenLastCalledWith(false);
    expect(exit).toHaveBeenCalledWith(130);
    exit.mockRestore();
  });

  it('reads the background from OSC 11, and falls back when the terminal is silent', async () => {
    const input: any = Object.assign(new EventEmitter(), { isTTY: false, resume: vi.fn(), pause: vi.fn() });
    const output: any = { write: () => {} };
    const t = open({ input, output });
    const asked = t.background([1, 1, 1], 200);
    input.emit('data', Buffer.from('\x1b]11;rgb:1212/1212/1212\x1b\\'));
    expect(await asked).toEqual([18, 18, 18]);
    expect(await t.background([1, 1, 1], 10)).toEqual([1, 1, 1]);
    t.restore();
  });

  it('never reads a late or split OSC 11 reply as a key', async () => {
    const input: any = Object.assign(new EventEmitter(), { isTTY: false, resume: vi.fn(), pause: vi.fn() });
    const keys: string[] = [];
    const t = open({ input, output: { write: () => {} } as any, onKey: (k: string) => keys.push(k) });
    // split across reads, in time
    const asked = t.background([1, 1, 1], 200);
    input.emit('data', Buffer.from('\x1b]11;rgb:1212/12'));
    input.emit('data', Buffer.from('12/1212\x1b'));
    input.emit('data', Buffer.from('\\'));
    expect(await asked).toEqual([18, 18, 18]);
    // late, after the wait gave up, with a key typed after it
    expect(await t.background([1, 1, 1], 5)).toEqual([1, 1, 1]);
    input.emit('data', Buffer.from('\x1b]11;rgb:ffff/ffff/ffff\x07'));
    input.emit('data', Buffer.from('\x1b]11;rgb:ff'));
    input.emit('data', Buffer.from('ff/ffff/ffff\x1b\\x'));
    expect(keys).toEqual(['x']);
    // the Esc key alone still skips
    input.emit('data', Buffer.from('\x1b'));
    expect(keys).toEqual(['x', '\x1b']);
    t.restore();
  });
});
