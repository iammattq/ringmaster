// The setup's opening (T256): the logo's launch, full screen, at up to 60 frames a second. Each frame is drawn for
// the time it's shown at (so a slow frame skips ahead, never slows the launch down), written as only the cells that
// changed, inside synchronized output. Any key skips to the end; reduced motion (RINGMASTER_REDUCED_MOTION=1 or
// --no-anim) shows the end at once. A terminal under 80 x 24, NO_COLOR or a dumb one gets a plain still.
import { BEATS, CREAM, frame, scene } from './logo.mjs';
import { encode } from './cells.mjs';
import { capabilities, clock, diff, later, open } from './term.mjs';

export const TAGLINE = 'a PM and a team of Claude Code sessions, steered from one board';
const GREY = [190, 190, 190], DIM = [110, 110, 110];
/** A dark theme's background (#121212), for blending when the terminal doesn't say its own. */
const FALLBACK_BG = [18, 18, 18];

/** Writes `text` into `cells` on `row`, centred, in `fg` faded in by `a` (0 to 1), over each cell's own background. */
export function overlay(cells, cols, row, text, fg, a, bg, { bold = false, shown = text.length, cursor = null } = {}) {
  if (a <= 0 || row < 0) return;
  const x0 = Math.max(0, Math.floor((cols - text.length) / 2));
  [...text].forEach((ch, k) => {
    const x = x0 + k, under = cells[row * cols + x]?.bg;
    if (x >= cols) return;
    if (k === shown && cursor) cells[row * cols + x] = { ch: '▏', fg: cursor, bg: under ?? null };
    if (k >= shown) return;
    const c = fg.map((v, m) => Math.round((under ?? bg)[m] + (v - (under ?? bg)[m]) * Math.min(1, a)));
    cells[row * cols + x] = { ch, fg: c, bg: under ?? null, bold };
  });
}

/** The cells of the intro at `t` seconds for a scene: the logo, the tagline typing on at the end, the hint. */
export function compose(sc, t, glyphs, bg, hint) {
  const cells = encode(glyphs, sc, frame(sc, t), bg);
  const [a, b] = BEATS.tagline, k = Math.min(1, Math.max(0, (t - a) / (b - a)));
  const shown = Math.round(k * TAGLINE.length);
  overlay(cells, sc.cols, Math.round(sc.taglineRow), TAGLINE, GREY, t >= a ? 1 : 0, bg, { shown, cursor: k < 1 ? CREAM : null });
  if (hint) overlay(cells, sc.cols, sc.rows - 2, hint, DIM, 1, bg);
  return cells;
}

/** The plain still: no colour, no motion, for a terminal that can't take the full one. */
export function plainLogo() {
  return ['', '   ( )  R i n g m a s t e r', '', `   ${TAGLINE}`, ''].join('\n');
}

/**
 * Runs the intro. `wait`: after the launch, hold the logo until a key (the `--intro` preview); otherwise return
 * as soon as it has played (or been skipped). Resolves when done; the terminal is restored only if `keep` is false.
 */
export async function runIntro({ reduced = false, wait = false, keep = false, env = process.env } = {}) {
  const caps = capabilities(env);
  if (caps.plain) { process.stdout.write(plainLogo() + '\n'); return; }
  let skip = false, done = null;
  const term = open({ onKey: () => { if (done) done(); else skip = true; } });
  const bg = await term.background(FALLBACK_BG);
  let sc = scene(process.stdout.columns, process.stdout.rows), prev = null, small = false;
  // a resize lays the logo out again; one below 80 x 24 ends the launch and leaves the plain still
  const onResize = () => {
    if (capabilities(env).plain) { small = true; skip = true; if (done) done(); return; }
    sc = scene(process.stdout.columns, process.stdout.rows); prev = null; term.write('\x1b[0m\x1b[2J');
  };
  process.stdout.on('resize', onResize);
  const draw = (t, hint) => {
    const cells = compose(sc, t, caps.glyphs, bg, hint);
    term.frame(diff(prev, cells, sc.cols, caps.colour));
    prev = cells;
  };
  const start = clock();
  if (!reduced) {
    while (!skip) {
      const t = (clock() - start) / 1000;
      if (t >= BEATS.end) break;
      draw(t, 'any key skips');
      const next = start + Math.ceil(((clock() - start) * 60) / 1000 + 0.001) * (1000 / 60);
      await later(next - clock());
    }
  }
  if (!small) draw(BEATS.end + 1, wait ? 'any key closes' : '');
  if (wait && !small) await new Promise(r => { done = r; });
  process.stdout.removeListener('resize', onResize);
  if (small) { term.restore(); process.stdout.write(plainLogo() + '\n'); return; }
  if (!keep) term.restore();
  return term;
}
