'use client';
// T370 (D-T368logo): the hero's ring plays its intro (ring-intro.ts), then stays the still ring. T380: only when <html> has
// .intro (OPENING_SCRIPT: a first visit, motion allowed); otherwise the still ring at once. Its data-state runs the rest
// of the opening in globals.css:
//   wait     until the script runs (a CSS hold shows everything anyway if it never does)
//   playing  the ring rides in (the loader's ride, one move) and holds, then the word mark and the copy fade in at
//            their times; the stage waits hidden
//   stage    the Claude strip, then the board: at STAGE_AT if the stage is in view, else once it scrolls into view
//   done     the settled page
// runOpening (ring-intro.ts) takes it from playing to stage to done, and skips to done on a key, a click or a tap, or an
// early scroll.
import { useEffect, useId, useRef, useState } from 'react';
import { DASH, GAP, INTRO_MS, introFrame, OFFSET, type OpeningState, runOpening, STILL, STROKE, TUNNEL } from './ring-intro';

export function RingIntro() {
  const [state, setState] = useState<OpeningState>('wait');
  const path = useRef<SVGPathElement>(null);
  const tunnel = 'ring-tunnel-' + useId().replace(/:/g, '');
  useEffect(() => {
    setState(document.documentElement.classList.contains('intro') ? 'playing' : 'done');
  }, []);
  // the ring, drawn frame by frame (review 3: the loader's ride in, one move); its last frame is the still ring, held
  // while the rest plays
  useEffect(() => {
    if (state !== 'playing') return;
    const t0 = performance.now();
    let raf = 0;
    const frame = (now: number) => {
      const t = Math.min(now - t0, INTRO_MS), fr = introFrame(t), p = path.current;
      if (p) {
        p.setAttribute('visibility', fr ? 'visible' : 'hidden');
        if (fr) { p.setAttribute('d', fr.d); p.setAttribute('stroke-dashoffset', String(fr.offset)); }
      }
      if (t < INTRO_MS) raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [state]);
  // the opening's turns, and its skips
  useEffect(() => {
    if (state === 'playing' || state === 'stage') return runOpening(state, setState, document.getElementById('stage'));
  }, [state]);
  return (
    <span data-ring="" data-intro="" data-state={state}>
      <svg viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth={STROKE} strokeLinecap="round">
        <path className="still" d={STILL} pathLength={100} strokeDasharray={`${DASH} ${GAP}`} strokeDashoffset={OFFSET} />
        {state === 'playing' && <>
          <defs>
            <linearGradient id={tunnel} gradientUnits="userSpaceOnUse" x1="-32" y1="8" x2="48" y2="8">
              {TUNNEL.map(([o, a]) => <stop key={o} offset={o} stopColor="currentColor" stopOpacity={a} />)}
            </linearGradient>
          </defs>
          <path ref={path} pathLength={100} strokeDasharray={`${DASH} ${GAP}`} stroke={`url(#${tunnel})`} visibility="hidden" />
        </>}
      </svg>
    </span>
  );
}
