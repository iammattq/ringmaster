// T260: the loader a slow project switch shows in the cleared area: the board's own launch loop (index.html's script,
// T204/T210), lifted, not redrawn: the ring's three dashes laid out as a line ride out of a soft tunnel on the left, up
// one loop into the ring, hold as the logo, then roll on round and down into a tunnel on the right, and again. Just the
// ring, no word mark; in the startup's own ink (startup.css: the cream #f5e9cf in dark, the ink in light) and at its
// size. The setup screen's ring (T256) is a different drawing and stays its own.
// The numbers and the path are index.html's; test/board-ring-loader.test.ts keeps them one. Reduce Motion: the still ring.
import { useEffect, useId, useRef } from 'react';

/** One loop (index.html's LOOP). */
export const LOOP_MS = 4200;
/** When the line first fills the ring (the still logo, to HOLD_MS). */
export const FILL_MS = 1500;
const HOLD_MS = 2500, GONE_MS = 4000;
const R = 6.5, L = 2 * Math.PI * R, CX = 8, CY = 8, BY = CY + R;
/** The tunnels' mouths: this many units each side of the ring's centre. */
const MOUTH = 40, IN = -(MOUTH + 1), OUT = 2 * L + MOUTH + 1;
const ramp = (t: number, a: number, b: number) => Math.min(1, Math.max(0, (t - a) / (b - a)));
const out = (p: number) => 1 - (1 - p) ** 3, inn = (p: number) => p * p * p;
const f = (n: number) => n.toFixed(3);
/** A point on the track, s along it from the loop's foot (before 0: the run in; after L: the run out). */
const on = (s: number): [number, number] => (s <= 0 ? [CX + s, BY] : s >= L ? [CX + s - L, BY] : [CX + R * Math.sin(s / R), CY + R * Math.cos(s / R)]);
const pt = (s: number) => { const [x, y] = on(s); return `${f(x)} ${f(y)}`; };
/** The line from its tail (h - L) to its head (h): the run in, the loop (in arcs of at most a half turn), the run out. */
function line(h: number) {
  const a = h - L;
  let d = `M ${pt(a)}`;
  if (a < 0) d += ` L ${pt(Math.min(h, 0))}`;
  const s0 = Math.max(a, 0), s1 = Math.min(h, L);
  if (s1 > s0) {
    const n = Math.max(1, Math.ceil((s1 - s0) / R / Math.PI - 1e-6));
    for (let i = 1; i <= n; i++) d += ` A ${f(R)} ${f(R)} 0 0 0 ${pt(s0 + ((s1 - s0) * i) / n)}`;
  }
  if (h > L) d += ` L ${pt(h)}`;
  return d;
}
/** The ring's path `t` ms into a loop. */
export const loopPath = (t: number) => {
  const m = ((t % LOOP_MS) + LOOP_MS) % LOOP_MS;
  return line(m < HOLD_MS ? IN + (L - IN) * out(ramp(m, 0, FILL_MS)) : L + (OUT - L) * inn(ramp(m, HOLD_MS, GONE_MS)));
};
/** The still ring (index.html's path, startup.css's dashes). */
export const STILL = 'M 8 1.5 A 6.5 6.5 0 0 0 8 14.5 A 6.5 6.5 0 0 0 8 1.5';
/** The tunnels' soft mask (index.html's #rm-su-tunnel): [offset, opacity]. */
export const TUNNEL: [number, number][] = [[0, 0], [0.0563, 0.156], [0.1125, 0.5], [0.1688, 0.844], [0.225, 1], [0.775, 1], [0.8313, 0.844], [0.8875, 0.5], [0.9437, 0.156], [1, 0]];

/** The loader's ring: the launch loop from its start (the line out of the left tunnel) at mount, or the still ring. */
export function RingLoader({ still = false }: { still?: boolean }) {
  const path = useRef<SVGPathElement>(null);
  const id = useId().replace(/:/g, '');
  useEffect(() => {
    if (still) return;
    const t0 = performance.now();
    let raf = 0;
    const frame = (now: number) => {
      const el = path.current;
      if (!el) return;
      el.setAttribute('d', loopPath(now - t0));
      raf = requestAnimationFrame(frame);
    };
    frame(t0);
    return () => cancelAnimationFrame(raf);
  }, [still]);
  return (
    <svg className="rm-ring-loader" viewBox="0 0 16 16" role="img" aria-label="Loading the project">
      {still
        ? <path className="still" d={STILL} pathLength="100" />
        : <>
          <defs>
            <linearGradient id={`rm-tunnel-${id}`} gradientUnits="userSpaceOnUse" x1="-32" y1="8" x2="48" y2="8">
              {TUNNEL.map(([o, a]) => <stop key={o} offset={o} stopColor="currentColor" stopOpacity={a} />)}
            </linearGradient>
          </defs>
          <path ref={path} className="loop" d={loopPath(0)} pathLength="100" stroke={`url(#rm-tunnel-${id})`} />
        </>}
    </svg>
  );
}
