// The setup's screens (T256): one page at a time, drawn as cells (term.mjs diffs them out). A page is plain data
// (the flow changes it, then asks for a redraw); `render(page, t)` draws it at `t` ms, so everything that moves is
// a function of time: the box traces its border in from its title, btop-style, then its rows fade in one after
// another; the running row's mark turns (the ring's three arcs) and a sheen crosses its label; a row that passes
// lights up and settles. Warm white throughout: the board's cream, its brightness for emphasis, no other hue but a
// soft red for what failed.
import { CREAM, HOT } from './logo.mjs';

export const TEXT = [222, 216, 204], DIM = [128, 123, 114], FAINT = [78, 75, 70], RED = [230, 116, 104];
const BORDER = [104, 100, 92];

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const mix = (a, b, k) => a.map((v, i) => Math.round(v + (b[i] - v) * clamp(k)));
const ease = x => 1 - (1 - clamp(x)) ** 3;

/** How long things take, in ms. */
export const TIMING = { trace: 320, rowGap: 70, fade: 160, pop: 420, spin: 90 };

/** A blank screen of cells, and a way to write into it. */
export function screen(cols, rows) {
  const cells = Array.from({ length: cols * rows }, () => ({ ch: ' ', fg: null, bg: null }));
  const put = (x, y, text, fg = TEXT, bold = false) => {
    if (y < 0 || y >= rows) return;
    [...text].forEach((ch, k) => { if (x + k >= 0 && x + k < cols) cells[y * cols + x + k] = { ch, fg, bg: null, bold }; });
  };
  return { cols, rows, cells, put };
}

/** `text` wrapped to `width` columns, on spaces. */
export function wrap(text, width) {
  const out = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (const word of para.split(' ')) {
      if (line && line.length + 1 + word.length > width) { out.push(line); line = word; } else line = line ? `${line} ${word}` : word;
    }
    out.push(line);
  }
  return out;
}

/** A command in lines of at most `width` columns: broken at spaces, each line but the last ending in ` \\` (the lines
 *  after the first are drawn 2 columns in), so a copy of all of them still runs as one command. */
export function cmdLines(text, width) {
  if (text.length <= width) return [text];
  const out = [];
  let line = '';
  for (const word of text.split(' ')) {
    const room = width - (out.length ? 2 : 0) - 2;
    if (line && line.length + 1 + word.length > room) { out.push(`${line} \\`); line = word; } else line = line ? `${line} ${word}` : word;
  }
  out.push(line);
  return out;
}

/** `text` cut to `n` columns, with an ellipsis if it was longer. */
const fit = (text, n) => (text.length <= n ? text : n > 1 ? `${text.slice(0, n - 1)}…` : '');

/** The marks, by a row's state. */
const SPIN = ['◜', '◝', '◞', '◟'];

/**
 * Draws `page` at `t` ms on a `cols` x `rows` screen. A page:
 *   { step: '1 of 5 · checks', title, shownAt (ms: the box starts tracing in), rows: [{ label, found, state, at }],
 *     body: [{ text, kind: 'text' | 'cmd' | 'note' | 'ask' }], log: [lines], keys }
 * A row can be a { head } over the ones after it, a { gap }, or { text } alone, a command shown whole (T975).
 * A row's state is 'todo', 'run', 'ok', 'warn', 'need', 'fail' or 'skip'; `at` is when it got there (for its pop).
 */
export function render(page, t, cols, rows, { reduced = false } = {}) {
  const s = screen(cols, rows);
  const w = Math.min(cols - 4, 96), x0 = Math.floor((cols - w) / 2);
  const since = reduced ? 1e9 : t - (page.shownAt ?? 0);
  // the header: the ring and the name, and where we are
  // the ring in the header lights once when the setup is done
  const glow = page.doneAt != null && !reduced ? Math.max(0, 1 - Math.abs(t - page.doneAt - 300) / 300) : 0;
  s.put(x0, 1, '◯', mix(CREAM, HOT, glow), true);
  s.put(x0 + 2, 1, 'Ringmaster', CREAM, true);
  s.put(x0 + 14, 1, 'setup', DIM);
  if (page.step) s.put(x0 + w - page.step.length, 1, page.step, DIM);
  let y = 3;
  // the box gives up rows (a long doctor's list, T277) before the words under it are cut: room for those and the keys
  const room = rowRoom(page, cols, rows);
  if (page.rows || page.log || page.lines) y = box(s, page, x0, y, w, since, t, reduced, room);
  // under the box: what it says, the commands, the question
  y += 1;
  for (const b of page.body ?? []) {
    const a = ease((since - TIMING.trace - 60) / TIMING.fade);
    if (b.kind === 'cmd') {
      // a command too long for the line wraps with a shell continuation, so it still pastes as one command
      const lines = cmdLines(b.text, w - 4);
      lines.forEach((l, i) => s.put(x0 + 4 + (i ? 2 : 0), y++, l, mix(FAINT, CREAM, a), true));
      const last = lines.at(-1).length + (lines.length > 1 ? 2 : 0);
      if (b.note) {
        const at = Math.max(last + 4, 32);
        if (at + b.note.length <= w - 4) s.put(x0 + 4 + at, y - 1, b.note, mix(FAINT, DIM, a));
        else s.put(x0 + 4, y++, fit(b.note, w - 4), mix(FAINT, DIM, a));
      }
      continue;
    }
    if (b.kind === 'gap') { y++; continue; }
    if (b.kind === 'next') { s.put(x0 + 2, y, b.text, mix(FAINT, DIM, a)); s.put(x0 + 2 + 24, y++, b.cmd, mix(FAINT, CREAM, a), true); continue; }
    for (const line of wrap(b.text, w - 2)) s.put(x0 + 2, y++, line, mix(FAINT, b.kind === 'note' ? DIM : b.cream ? CREAM : TEXT, a), b.kind === 'ask' || !!b.cream);
  }
  // rows out of the box scroll (↑↓, PgUp PgDn: pages() takes them), and the keys say so
  const keys = page.keys && (page.rows?.length ?? 0) > room && room >= 3 ? `${page.keys} · ↑↓ scroll` : page.keys;
  if (keys) s.put(x0 + 2, rows - 2, keys, DIM);
  return s.cells;
}

/** Lines the box's fixed parts take (its border, its lines, padding and log), beside its rows. */
const boxFixed = page => (page.lines?.length ?? 0) + (page.pad ? 2 : 0) + (page.log ? Math.max(1, page.logRows ?? 6) + 1 : 0) + 2;

/** How many of the page's rows the box has room for on a `cols` x `rows` screen, the words under it kept whole. */
export function rowRoom(page, cols, rows) {
  const w = Math.min(cols - 4, 96);
  return rows - 2 - 1 - bodyHeight(page.body ?? [], w) - 3 - 1 - boxFixed(page);
}

/** How many lines the words under the box take, as render draws them. */
function bodyHeight(body, w) {
  let n = 0;
  for (const b of body) {
    if (b.kind === 'cmd') {
      const lines = cmdLines(b.text, w - 4), last = lines.at(-1).length + (lines.length > 1 ? 2 : 0);
      n += lines.length + (b.note && Math.max(last + 4, 32) + b.note.length > w - 4 ? 1 : 0);
    } else if (b.kind === 'gap' || b.kind === 'next') n++;
    else n += wrap(b.text, w - 2).length;
  }
  return n;
}

/** The latest row to have started. */
const focusOf = all => all.reduce((f, r, i) => (r.state && r.state !== 'todo' ? i : f), 0);

/**
 * Where a box of `room` lines starts in `all`: where it was scrolled to (`scroll`, `{ start, focus }`), while no row has
 * started since; else where it keeps the latest row to have started in view.
 */
export function windowStart(all, room, scroll) {
  const last = Math.max(0, all.length - room), focus = focusOf(all);
  const start = scroll && scroll.focus === focus ? scroll.start : focus - room + 2;
  return Math.max(0, Math.min(start, last));
}

/** The page scrolled by `by` rows on a `cols` x `rows` screen, as `{ start, focus }`; null when everything fits. */
export function scrolled(page, by, cols, rows) {
  const all = page.rows ?? [], room = rowRoom(page, cols, rows);
  if (all.length <= room || room < 3) return null;
  const start = Math.max(0, Math.min(windowStart(all, room, page.scroll) + by, all.length - room));
  return { start, focus: focusOf(all) };
}

/**
 * The rows a box of `room` lines shows of `all`: every one when they fit, else a window (see windowStart), with a line
 * for how many are above and below it. Each shown row keeps its index (`i`).
 */
export function windowRows(all, room, scroll) {
  const rows = all.map((r, i) => ({ r, i }));
  if (all.length <= room || room < 3) return rows;
  const start = windowStart(all, room, scroll);
  const shown = rows.slice(start, start + room);
  if (start > 0) shown[0] = { r: { more: `↑ ${start + 1} more above` }, i: start };
  const below = all.length - (start + room);
  if (below > 0) shown[shown.length - 1] = { r: { more: `↓ ${below + 1} more below` }, i: start + room - 1 };
  return shown;
}

/** The box: its border traced in from the title, its rows, an optional log window under a dotted rule. */
function box(s, page, x, y, w, since, t, reduced, room = Infinity) {
  const logN = page.log ? Math.max(1, page.logRows ?? 6) : 0;
  const shown = windowRows(page.rows ?? [], room, page.scroll);
  const inner = shown.length + (page.lines?.length ?? 0) + (page.pad ? 2 : 0);
  const h = inner + (logN ? logN + 1 : 0) + 2;
  // the perimeter, from the title's left both ways round, so the border grows out of the title
  const title = ` ${page.title ?? ''} `, tx = x + 3;
  const ring = [];
  for (let i = x + 1; i < x + w - 1; i++) ring.push([i, y]);
  for (let j = y + 1; j < y + h - 1; j++) ring.push([x + w - 1, j]);
  for (let i = x + w - 2; i > x; i--) ring.push([i, y + h - 1]);
  for (let j = y + h - 2; j > y; j--) ring.push([x, j]);
  const corner = { [`${x},${y}`]: '╭', [`${x + w - 1},${y}`]: '╮', [`${x},${y + h - 1}`]: '╰', [`${x + w - 1},${y + h - 1}`]: '╯' };
  const p = reduced ? 1 : ease(since / TIMING.trace), n = ring.length, start = 2;
  const drawn = Math.ceil(p * (n / 2 + 4));
  for (let k = 0; k < n; k++) {
    // two heads leave the title, one each way, and meet at the bottom
    const d = Math.min((k - start + n) % n, (start - k + n) % n);
    if (d > drawn) continue;
    const [cx, cy] = ring[k], head = clamp(1 - (drawn - d) / 6);
    const ch = cy === y || cy === y + h - 1 ? '─' : '│';
    s.put(cx, cy, ch, mix(BORDER, HOT, head * (p < 1 ? 1 : 0)));
  }
  if (p > 0.15) for (const [k, ch] of Object.entries(corner)) {
    const [cx, cy] = k.split(',').map(Number);
    if (cy === y || p > 0.85) s.put(cx, cy, ch, BORDER);
  }
  // the title, set into the border: ─┐ title ┌─
  const ta = ease((since - 40) / TIMING.fade);
  s.put(tx - 1, y, '┐', BORDER); s.put(tx + title.length, y, '┌', BORDER);
  s.put(tx, y, title, mix(FAINT, CREAM, ta), true);
  // the rows, one after another, dimmed in as the border traces (the box is never empty)
  let ry = y + 1 + (page.pad ? 1 : 0);
  // one column for what was found; a label longer than it pushes only its own row's text along
  const labelW = page.labelW ?? Math.min(34, Math.max(24, ...(page.rows ?? []).filter(r => r.label).map(r => r.label.length + 3)));
  shown.forEach(({ r, i }) => drawRow(s, r, x + 2, ry++, w - 4, labelW, since - 60 - i * (TIMING.rowGap / 2), t, reduced));
  (page.lines ?? []).forEach((l, i) => {
    const a = reduced ? 1 : ease((since - TIMING.trace - i * TIMING.rowGap) / TIMING.fade);
    if (l.field != null) {
      // a line being typed: the value in cream, the cursor after it, blinking
      const v = fit(l.field, w - 8);
      s.put(x + 3, ry, '›', mix(FAINT, DIM, a));
      s.put(x + 5, ry, v, mix(FAINT, CREAM, a), true);
      if (reduced || Math.floor(t / 530) % 2 === 0) s.put(x + 5 + [...v].length, ry, '█', mix(FAINT, CREAM, a));
      ry++;
      return;
    }
    if (l.indent) { s.put(x + 3 + l.indent, ry++, fit(l.text, w - 6 - l.indent), mix(FAINT, DIM, a)); return; }
    if (l.mark) {
      const mc = { ok: CREAM, warn: HOT, fail: RED, todo: DIM }[l.state ?? 'todo'];
      s.put(x + 5, ry, l.mark, mix(FAINT, mc, a), true);
      s.put(x + 7, ry++, fit(l.text, w - 10), mix(FAINT, l.state === 'todo' ? DIM : TEXT, a));
      return;
    }
    s.put(x + 3, ry++, l.text, mix(FAINT, l.dim ? DIM : l.cream ? CREAM : TEXT, a), !!l.bold);
    if (l.right) s.put(x + 3 + (l.at ?? 40), ry - 1, l.right, mix(FAINT, DIM, a));
  });
  if (page.pad) ry++;
  if (logN) {
    s.put(x + 2, ry, '┄'.repeat(w - 4), FAINT);
    const lines = page.log.slice(-logN);
    lines.forEach((l, i) => s.put(x + 3, ry + 1 + i, fit(l, w - 6), i === lines.length - 1 ? TEXT : DIM));
  }
  return y + h;
}

function drawRow(s, r, x, y, w, labelW, since, t, reduced) {
  const a = reduced ? 1 : ease(since / TIMING.fade);
  if (a <= 0 || r.gap) return;
  // a group's name (the doctor's three, T277), and the line for rows scrolled out of the box
  if (r.head) { s.put(x + 1, y, r.head, mix(FAINT, CREAM, a), true); return; }
  if (r.more) { s.put(x + 3, y, r.more, mix(FAINT, DIM, a)); return; }
  if (r.text != null) { s.put(x + 3, y, r.text, mix(FAINT, TEXT, a)); return; }
  const pop = reduced ? 0 : 1 - ease((t - (r.at ?? -1e9)) / TIMING.pop);
  let mark = '·', mc = DIM, lc = TEXT, fc = DIM;
  if (r.state === 'run') { mark = reduced ? '◌' : SPIN[Math.floor(t / TIMING.spin) % 4]; mc = CREAM; }
  else if (r.state === 'ok') { mark = '✓'; mc = mix(CREAM, HOT, pop); }
  else if (r.state === 'warn') { mark = '!'; mc = CREAM; fc = mix(DIM, CREAM, 0.35); }
  else if (r.state === 'need') { mark = '!'; mc = HOT; lc = CREAM; fc = CREAM; }
  else if (r.state === 'fail') { mark = '✗'; mc = RED; lc = CREAM; fc = RED; }
  else if (r.state === 'skip') { mark = '–'; mc = DIM; lc = DIM; }
  else { lc = DIM; }
  s.put(x + 1, y, mark, mix(FAINT, mc, a), r.state !== 'todo');
  if (r.state === 'run' && !reduced) {
    // a sheen crosses the running label, the logo's, in small
    const pos = ((t / 1000) * 28) % (r.label.length + 14) - 7;
    [...r.label].forEach((ch, k) => s.put(x + 3 + k, y, ch, mix(TEXT, HOT, Math.exp(-(((k - pos) / 3) ** 2)))));
  } else s.put(x + 3, y, r.label, mix(FAINT, mix(lc, HOT, pop * 0.6), a), r.state === 'need' || r.state === 'fail');
  const fx = Math.max(labelW, r.label.length + 2);
  if (r.state === 'run' && r.since != null) { bar(s, x + 3 + fx, y, t, r.since, reduced); return; }
  if (r.found) s.put(x + 3 + fx, y, fit(r.found, w - fx - 4), mix(FAINT, fc, a));
}

/** m:ss */
export const clockText = ms => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;

/**
 * The bar for a slow step (the board page's build): it can't say what's left, so it doesn't pretend to. A light runs
 * along it and back, leaving the cells it passed lit a while, and the time so far stands after it.
 */
function bar(s, x, y, t, since, reduced) {
  const n = 18, el = t - since;
  const pos = reduced ? -99 : ((Math.sin(el / 700 - Math.PI / 2) + 1) / 2) * (n - 1);
  for (let k = 0; k < n; k++) {
    const g = Math.exp(-(((k - pos) / 2.2) ** 2));
    s.put(x + k, y, g > 0.12 ? '■' : '·', mix(FAINT, g > 0.7 ? HOT : CREAM, Math.max(0.25, g)));
  }
  s.put(x + n + 2, y, clockText(el), DIM);
}

/** Whether anything on `page` still moves at `t` (so the flow keeps drawing frames), or it can sit still. */
export function moving(page, t) {
  const since = t - (page.shownAt ?? 0);
  const n = (page.rows?.length ?? 0) + (page.lines?.length ?? 0);
  if (since < TIMING.trace + n * TIMING.rowGap + TIMING.fade + 100) return true;
  if ((page.lines ?? []).some(l => l.field != null)) return true; // the cursor blinks
  if (page.doneAt != null && t - page.doneAt < 700) return true;
  return (page.rows ?? []).some(r => r.state === 'run' || t - (r.at ?? -1e9) < TIMING.pop);
}
