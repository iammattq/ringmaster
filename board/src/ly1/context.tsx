// The PM's context as a fill (T47, T55): levain's ProgressRing (xs) in the header's vitals (PmVitals.tsx) and its
// ProgressBar (xs) on the context warning (W-pm-context, Board.tsx, faces.tsx). Both fill against CAP, plain below
// AMBER, amber from AMBER, red from RED (vitals.ts, T63).
//
// Amber stays the board's own (--rm-amber, the "waiting on you" amber): levain's Cobalt Mono caution is a different
// ochre (T21), and the designer keeps the board's amber everywhere (D-amber), so the caution tone draws in ours
// (levain's className merges over the tone's colour). Red is levain's danger (error-fg), as --rm-red already was.
import { ProgressBar, ProgressRing, type ProgressTone } from '@levain/ui-react';
import { CAP, contextFill, tokens, tokenTone } from '../vitals';

/** "137k of 350k" */
export const contextOf = (n: number) => `${tokens(n)} of ${tokens(CAP)}`;

const TONE: Record<'ok' | 'amber' | 'red', ProgressTone> = { ok: 'default', amber: 'caution', red: 'danger' };

/** The board's word for the context's tone (the data hooks), and what levain's ring and bar take for `n` tokens. */
export function contextMeter(n: number) {
  const tone = tokenTone(n) ?? 'ok';
  return {
    tone,
    props: {
      size: 'xs' as const,
      value: n,
      max: CAP,
      tone: TONE[tone],
      'aria-valuetext': contextOf(n),
      className: tone === 'amber' ? 'text-[var(--rm-amber)]' : undefined,
    },
  };
}

/** The vitals' ring: levain's xs ring, named "PM context" and read as "272k of 350k"; the number is in its hover title. */
export function PmContextRing({ n, decorative }: { n: number; decorative?: boolean }) {
  const { tone, props } = contextMeter(n);
  return (
    <span className="inline-flex" data-pm-tokens={tone} data-fill={Math.round(contextFill(n) * 100)} title={decorative ? undefined : `PM context ${contextOf(n)}`}>
      <ProgressRing {...props} label="PM context" decorative={decorative} />
    </span>
  );
}

/**
 * The warning's bar: levain's xs bar, the number beside it ("328k of 350k"); it fills its row. levain hides its visible
 * number from assistive tech (the meter carries it as valuetext, which a card's read-out doesn't include), so the
 * number goes in again, unseen: the card says it, as the stand-in's visible number did (a levain gap, GAPS.md).
 */
export function PmContextBar({ n }: { n: number }) {
  const { tone, props } = contextMeter(n);
  return (
    <span className="block" data-ctx-bar={tone}>
      <ProgressBar {...props} label="PM context" valueLabel={contextOf(n)} />
      <span className="sr-only" data-ctx-text>{contextOf(n)}</span>
    </span>
  );
}
