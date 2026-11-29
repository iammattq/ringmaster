// A merge card's pull request on the dev repository (T321): its number and checks on the card's face, its link and
// checks in the opened card; and Releases' counts of PRs and releases for today, this week and this month.
import { Button } from '@levain/ui-react';
import { ExternalLink } from 'lucide-react';
import type { PrCounts, PullRequest } from '../../core/types';

// as items.tsx's (not imported: items.tsx imports this file)
const muted = 'text-[var(--color-text-muted)]';
const faint = 'text-[var(--color-text-faint,var(--color-text-muted))]';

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

/** Releases' PR block: opened, merged and released for today, this week and this month, then the last few PRs. */
export function PrStats({ prs }: { prs: PrCounts }) {
  return (
    <section className="space-y-xs" data-pr-counts>
      <h3 className="type-label border-b border-[var(--color-border-subtle)] pb-3xs">Pull requests and releases</h3>
      <div className="overflow-x-auto">
        <table className="type-body-sm w-full tabular-nums">
          <thead>
            <tr className={'type-caption text-left ' + muted}>
              <th className="py-3xs pr-sm font-normal" scope="col"><span className="sr-only">Period</span></th>
              <th className="py-3xs pr-sm text-right font-normal" scope="col">PRs opened</th>
              <th className="py-3xs pr-sm text-right font-normal" scope="col">PRs merged</th>
              <th className="py-3xs text-right font-normal" scope="col">Releases</th>
            </tr>
          </thead>
          <tbody>
            {prs.counts.map(c => (
              <tr key={c.label} className="border-t border-[var(--color-border-subtle)]">
                <th scope="row" className="py-3xs pr-sm text-left font-normal">{c.label}</th>
                <td className="py-3xs pr-sm text-right">{c.opened}</td>
                <td className="py-3xs pr-sm text-right">{c.merged}</td>
                <td className="py-3xs text-right">{c.releases}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {prs.recent.length > 0 && (
        <ul className="space-y-3xs" aria-label="The latest pull requests">
          {prs.recent.map(p => (
            <li key={p.branch} className="type-body-sm flex gap-xs">
              <a href={p.url} target="_blank" rel="noreferrer" className="w-12 shrink-0 tabular-nums underline-offset-2 hover:underline">#{p.number}</a>
              <span className="min-w-0 flex-1 truncate">{p.title ?? p.branch}</span>
              <span className={'type-caption shrink-0 pt-[2px] ' + (p.state === 'open' && p.checks === 'fail' ? 'text-[var(--rm-amber)]!' : faint)}>{checksWords(p)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
