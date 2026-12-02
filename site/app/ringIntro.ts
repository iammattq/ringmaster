// T370 (D-T368logo): the logo's intro, in the designer's words: "Starting from a dot, it splits into three, and
// splashes down as three lines and then loops up into the circle. All in 1s." T380 round 2 (L-T380s, the storyboard the
// designer picked, reports/T380.md): the whole opening at a human pace, 8 s on a first visit (OPENING_SCRIPT's cookie):
// a blank 300 ms, the ring drawn 2.4 s, a 600 ms hold on the logo, the word mark, the copy line by line, then the
// Claude strip and the board once the stage is in view. RingIntro.tsx runs it; globals.css holds the fades. Review 3
// (L-T380b, the designer: "it's one fluid animation like the waiting icon"): the ring is the board's launch loop's ride
// in (board/src/ly1/RingLoader.tsx, index.html's startup): the three dashes laid out as one line ride out of a soft
// tunnel on the left and up one loop into the ring, in one eased move. No dots, no stages.
/** The board's still ring (RingLoader's STILL, drawn with pathLength 100, dashes 23.333 10, offset 28.333). */
export const STILL = 'M 8 1.5 A 6.5 6.5 0 0 0 8 14.5 A 6.5 6.5 0 0 0 8 1.5';
export const DASH = 23.333, GAP = 10, OFFSET = 28.333;
/** The ring's beats, in ms from the opening's start: a blank 300 ms, then the line rides in and loops up into the ring,
 * one move on the loader's own curve (a cubic ease-out), drawn by 2.7 s as the storyboard has it: the loader's 1.5 s
 * fill stretched to 2.4 s, so it lands as gently as the loader does and the copy keeps its times. */
export const BEATS = { ride: 300, ring: 2700 } as const;
export const INTRO_MS = BEATS.ring;
/** The hold on the logo before the word mark. */
export const HOLD_MS = 600;
/** The word mark, then the copy line by line: [start, length] in ms from the opening's start, each levain's --ease-out
 * (globals.css's opening rules carry these numbers; test/t380-opening.test.ts keeps them in step). */
export const COPY_BEATS = { markrow: [3300, 700], h1: [4200, 700], sub: [5000, 600], install: [5700, 600] } as const;
/** The stage's turn: at 6.5 s if it's in view (a part of it that shows, a Claude window or the board, at least
 * STAGE_VIEW px above the screen's foot: at 1440 × 900 the strip shows 136 px, on a phone none), else as soon as it
 * scrolls into view (or past it, in one jump). Then the Claude strip, then the board rising 16 px: [start, length] in ms from the stage's turn. */
export const STAGE_AT = 6500, STAGE_VIEW = 120;
export const STAGE_BEATS = { strip: [0, 600], board: [700, 800] } as const;
export const STAGE_MS = 1500;
/** The whole opening when the stage is in view from the start. */
export const OPENING_MS = STAGE_AT + STAGE_MS;

export type OpeningState = 'wait' | 'playing' | 'stage' | 'done';
/** Keys that scroll the page: after the stage's turn they count as a scroll, not a skip. */
export const SCROLL_KEYS = [' ', 'PageDown', 'PageUp', 'ArrowDown', 'ArrowUp', 'Home', 'End'];
/** The stage has come into view, or been scrolled past: a part of it that shows (a Claude window or the board, not one
 * hidden on this screen) has its top STAGE_VIEW px up the screen, or above it. */
export function stageReached(stage: Element) {
  const parts = [...stage.querySelectorAll('.term, .win')];
  return (parts.length ? parts : [stage]).some(el => { const r = el.getBoundingClientRect(); return r.height > 0 && r.top <= innerHeight - STAGE_VIEW; });
}
/**
 * The opening's turns from `state` on (RingIntro's data-state): playing goes to stage at STAGE_AT once the stage is in
 * view (stageReached), or at the first scroll after that brings it in (or past it); stage goes to done after STAGE_MS.
 * Skips to done: a click or a tap (`click`: a finger's scroll starts with pointerdown but never clicks), or a key, at any
 * point; a scroll before the stage's turn. From the turn on, a scroll or a scrolling key is how the stage comes into
 * view, never a skip. No stage: done at its turn. Returns the stop (timers and listeners).
 */
export function runOpening(state: 'playing' | 'stage', to: (s: OpeningState) => void, stage: Element | null): () => void {
  const settle = () => to('done');
  const stops: (() => void)[] = [];
  const listen = <E extends Event>(type: string, f: (e: E) => void) => { const g = f as EventListener; addEventListener(type, g, { passive: true }); stops.push(() => removeEventListener(type, g)); };
  const after = (ms: number, f: () => void) => { const t = setTimeout(f, ms); stops.push(() => clearTimeout(t)); };
  let due = state === 'stage';
  if (state === 'playing') {
    after(STAGE_AT, () => { due = true; if (!stage) settle(); else if (stageReached(stage)) to('stage'); });
    listen('scroll', () => { if (!due) settle(); else if (stage && stageReached(stage)) to('stage'); });
  } else after(STAGE_MS, settle);
  listen<KeyboardEvent>('keydown', e => { if (!(due && SCROLL_KEYS.includes(e.key))) settle(); });
  listen('click', settle);
  return () => stops.forEach(f => f());
}
/** The cookie that marks the opening as seen: first-party, a year, read only by OPENING_SCRIPT. */
export const SEEN_COOKIE = 'rm_opening';

/**
 * Run in <head> before the first paint (layout.tsx). Dark mode: ?theme=light|dark wins (the captures use it), otherwise the
 * viewer's own setting, followed live. The opening: <html> gets .intro, and the seen cookie is set, when motion is
 * allowed and the cookie isn't there yet (or ?opening=1 asks to see it again); without .intro the page shows settled.
 */
export const OPENING_SCRIPT = `(function(){var d=document.documentElement,q=new URLSearchParams(location.search),t=q.get('theme'),m=matchMedia('(prefers-color-scheme: dark)');function set(){d.classList.toggle('dark',t==='dark'||(t!=='light'&&m.matches))}set();if(t!=='light'&&t!=='dark')m.addEventListener('change',set);var seen=/(?:^|; )${SEEN_COOKIE}=1(?:;|$)/.test(document.cookie);if(!matchMedia('(prefers-reduced-motion: reduce)').matches&&(!seen||q.get('opening')==='1')){d.classList.add('intro');document.cookie='${SEEN_COOKIE}=1; Max-Age=31536000; Path=/; SameSite=Lax'}})()`;

const R = 6.5, CX = 8, CY = 8, BY = CY + R, L = 2 * Math.PI * R;
/** The ring's width in its 16 box (the site's ring: 3.2 in 40). */
export const STROKE = 1.28;
/** The loader's numbers (RingLoader.tsx; test/site-ring-intro.test.ts keeps them one): the tunnels' mouths MOUTH units
 * each side of the ring's centre, the line's dash offset while it rides (its dashes ride with it), the tunnels' mask. */
const MOUTH = 40, IN = -(MOUTH + 1);
export const RIDE_OFFSET = 11.667;
export const TUNNEL: [number, number][] = [[0, 0], [0.0563, 0.156], [0.1125, 0.5], [0.1688, 0.844], [0.225, 1], [0.775, 1], [0.8313, 0.844], [0.8875, 0.5], [0.9437, 0.156], [1, 0]];
const ramp = (t: number, a: number, b: number) => Math.min(1, Math.max(0, (t - a) / (b - a)));
const out = (p: number) => 1 - (1 - p) ** 3;
const f = (n: number) => n.toFixed(3);
/** A point on the track, s along it from the loop's foot (before 0: the run in from the left). */
const on = (s: number): [number, number] => (s <= 0 ? [CX + s, BY] : [CX + R * Math.sin(s / R), CY + R * Math.cos(s / R)]);
const pt = (s: number) => { const [x, y] = on(s); return `${f(x)} ${f(y)}`; };
/** The line from its tail (h - L) to its head (h, at most L): the run in, then the loop in arcs of at most a half turn
 * (RingLoader's `line`, without the run out). */
function line(h: number) {
  const a = h - L;
  let d = `M ${pt(a)}`;
  if (a < 0) d += ` L ${pt(Math.min(h, 0))}`;
  const s0 = Math.max(a, 0), s1 = Math.min(h, L);
  if (s1 > s0) {
    const n = Math.max(1, Math.ceil((s1 - s0) / R / Math.PI - 1e-6));
    for (let i = 1; i <= n; i++) d += ` A ${f(R)} ${f(R)} 0 0 0 ${pt(s0 + ((s1 - s0) * i) / n)}`;
  }
  return d;
}

/** The ring `t` ms into the opening: nothing in the blank, then the riding line (pathLength 100, its dashes at
 * RIDE_OFFSET), then from INTRO_MS the still ring itself (the line filling the loop draws exactly that). */
export function introFrame(t: number): { d: string; offset: number } | null {
  if (t < BEATS.ride) return null;
  if (t >= INTRO_MS) return { d: STILL, offset: OFFSET };
  return { d: line(IN + (L - IN) * out(ramp(t, BEATS.ride, BEATS.ring))), offset: RIDE_OFFSET };
}
