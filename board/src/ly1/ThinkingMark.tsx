// The thinking mark (T140): the ring, at work while the board waits on the PM. One loop (board.css, --rm-think): the
// ring's three arcs shrink into dots at their centres, the dots turn together, collapse into the centre, a small burst
// of six rays goes out (T76's rays, in the text's colour), and the arcs draw back in where the rays end. CSS keyframes
// only. It stands before the words, an icon step over their size; the words carry the meaning, so it's hidden from screen readers.
// Reduce Motion: the still ring, as the Logo draws it.
import { useReducedMotion } from 'framer-motion';

/** The ring's arcs: each 84° of r 6.5, drawn here about 0° and turned to its place (the still ring's: 90°, 210°, 330°). */
const ARC = 'M12.83 3.651A6.5 6.5 0 0 1 12.83 12.349';
const ARMS = [90, 210, 330];
/** Six short rays from near the centre, three of them along the arcs: they end where the arcs draw back in. */
const RAYS = Array.from({ length: 6 }, (_, i) => {
  const a = ((30 + 60 * i) * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a), r = (n: number) => +n.toFixed(2);
  return `M${r(8 + 2 * c)} ${r(8 + 2 * s)}L${r(8 + 4.75 * c)} ${r(8 + 4.75 * s)}`;
});

/** The mark itself: `still` draws the ring at rest (Reduce Motion). */
export function ThinkingMarkView({ still }: { still: boolean }) {
  if (still) return (
    <svg className="ic rm-ring think" data-thinking="still" data-state="idle" viewBox="0 0 16 16" aria-hidden><circle cx="8" cy="8" r="6.5" pathLength="100" /></svg>
  );
  return (
    <svg className="ic think" data-thinking="moving" viewBox="0 0 16 16" aria-hidden>
      <g className="turn">
        {ARMS.map(a => <g key={a} transform={`rotate(${a} 8 8)`}><g className="in"><path className="arc" d={ARC} pathLength="1" /></g></g>)}
      </g>
      {RAYS.map(d => <path key={d} className="ray" d={d} pathLength="1" />)}
    </svg>
  );
}

/** The mark while the board waits on the PM. */
export const ThinkingMark = () => <ThinkingMarkView still={!!useReducedMotion()} />;
