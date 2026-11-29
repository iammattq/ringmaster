// The stage strip's tooltip (T52): what it says, and where it goes. Pure, so the harness tests cover it; the strip
// and its tooltip are drawn in faces.tsx.
import type { Progress, Stage } from '../../../core/types';

export const STAGES: Stage[] = ['queued', 'briefed', 'building', 'review', 'you', 'merged'];
export const STAGE_WORD: Record<Stage, string> = { queued: 'Queued', briefed: 'Briefed', building: 'Building', review: 'Review', you: 'For you', merged: 'Merged' };
export type StageOf = Progress['stages'][string];

/** What each stage means, in one plain line. */
export const STAGE_MEANS: Record<Stage, string> = {
  queued: 'In the queue; no one has it yet',
  briefed: 'Its brief is written; a member starts it next',
  building: 'A member is building it',
  review: 'Done; the PM is reviewing it',
  you: 'Waiting on you: a look or a merge',
  merged: 'Merged; it’s in',
};

/** Building's step in words: "step 2 of 4", "step 2", "none of 3 steps done yet"; '' when nothing is known. */
export function stepWords(s: StageOf): string {
  if (s.stage !== 'building') return '';
  if (s.step) return `step ${s.step}${s.steps ? ` of ${s.steps}` : ''}`;
  return s.steps ? `none of ${s.steps} steps done yet` : '';
}

/** A member card's time on its work when its start isn't known (T72): from its now's line, or from the PM's send-back
 *  when that's later. */
export function sinceOf(since: string | undefined, stages: StageOf[]): string | undefined {
  return [since, ...stages.map(s => s.since)].reduce<string | undefined>((a, b) => (b && (!a || Date.parse(b) > Date.parse(a)) ? b : a), undefined);
}

/**
 * A member card's time on its work (D-T334): from the card's start (taken.json's `at` for its code, carried in
 * progress.started) until it's done, through every step, commit, send-back and wait; the earliest when the card leads
 * with several codes. A card with no recorded start (none of its codes started, or one taken before `at` was kept)
 * falls back to sinceOf.
 */
export function onItSince(codes: string[], started: { id: string; at?: string }[] | undefined, since: string | undefined, stages: StageOf[]): string | undefined {
  const want = new Set(codes);
  const start = (started ?? []).filter(t => want.has(t.id) && t.at && Number.isFinite(Date.parse(t.at))).map(t => t.at!)
    .reduce<string | undefined>((a, b) => (!a || Date.parse(b) < Date.parse(a) ? b : a), undefined);
  return start ?? sinceOf(since, stages);
}

/** The tooltip's six rows, in order: each stage's words and whether it's done, now, or still to come. */
export function tipRows(s: StageOf): { stage: Stage; text: string; state: 'done' | 'now' | 'later' }[] {
  const at = STAGES.indexOf(s.stage), step = stepWords(s);
  return STAGES.map((x, i) => ({
    stage: x,
    text: STAGE_WORD[x] + (i === at && step ? ` · ${step}` : ''),
    state: i < at ? 'done' : i === at ? 'now' : 'later',
  }));
}

type Box = { left: number; top: number; right: number; bottom: number };
/**
 * Where the tooltip goes, in window pixels: under its strip, lined up with the strip's left edge, `gap` below it; above
 * it when there's no room under it and more above; always `margin` inside the window's sides.
 */
export function placeTip(anchor: Box, tip: { width: number; height: number }, view: { width: number; height: number }, gap = 6, margin = 8) {
  const left = Math.max(margin, Math.min(anchor.left, view.width - margin - tip.width));
  const below = anchor.bottom + gap, above = anchor.top - gap - tip.height;
  const fits = below + tip.height <= view.height - margin;
  const top = fits || (above < margin && view.height - anchor.bottom >= anchor.top) ? below : above;
  return { left, top, side: top === below ? 'below' as const : 'above' as const };
}
