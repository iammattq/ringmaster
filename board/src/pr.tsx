// A merge card's pull request on the dev repository (T321): its number and checks on the card's face, its link and
// checks in the opened card (Metrics draws the PR counts itself: PullRequests, T541).
import { Button } from '@levain/ui-react';
import { ExternalLink } from 'lucide-react';
import type { PullRequest } from '../../core/types';

// as items.tsx's (not imported: items.tsx imports this file)
const muted = 'text-[var(--color-text-muted)]';

/** The checks in a few words: "checks passed", "checks failed", "checks running"; a merged or closed PR says so. */
export function checksWords(pr: PullRequest): string {
  if (pr.state === 'merged') return 'merged';
  if (pr.state === 'closed') return 'closed';
  return pr.checks === 'pass' ? 'checks passed' : pr.checks === 'fail' ? 'checks failed' : 'checks running';
}

/** The card face's quiet mark: "PR #12 · checks passed" (a failed check in the board's amber). */
export const PrMark = ({ pr }: { pr: PullRequest }) => (
  <span data-pr={pr.number} data-pr-checks={pr.checks} className={pr.state === 'open' && pr.checks === 'fail' ? 'text-[var(--rm-amber)]' : undefined}>
    PR #{pr.number} · {checksWords(pr)}
  </span>
);

/** The opened card's PR: its link and its checks. */
export const PrLine = ({ pr }: { pr: PullRequest }) => (
  <div className="flex flex-wrap items-center gap-xs pt-xs" data-pr-line={pr.number}>
    <Button size="sm" variant="outline" Icon={ExternalLink} href={pr.url} external>Open PR #{pr.number}</Button>
    <span className={'type-caption ' + (pr.state === 'open' && pr.checks === 'fail' ? 'text-[var(--rm-amber)]!' : muted)}>{checksWords(pr)[0]!.toUpperCase() + checksWords(pr).slice(1)}</span>
  </div>
);
