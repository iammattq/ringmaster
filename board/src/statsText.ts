// A task's time, tokens and cost in words (T40): the Completed card's line, its dialog and a release's totals.
import type { StatsTotals, TaskStats, Tokens } from '../../core/types';

/** "2h 10m", "35m", "40s". */
export function duration(ms: number) {
  if (ms < 59_500) return `${Math.round(ms / 1000)}s`;
  const m = Math.round(ms / 60_000);
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`;
}
export const tokenSum = (t: Tokens) => t.input + t.output + t.cacheWrite + t.cacheRead;
/** "4.1M", "820k", "312". */
export const tokensShort = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n));
/** "1,234,567". */
export const tokensLong = (n: number) => n.toLocaleString('en-CA');
/** "$12", "$8.29", "$0.04"; null: "cost unknown". */
export const money = (n: number | null) => (n === null ? 'cost unknown' : n >= 10 ? `$${Math.round(n)}` : `$${n.toFixed(2)}`);
/** The card's quiet line: "2h 10m · 4.1M tokens · $12". */
export const summary = (s: TaskStats) => `${duration(s.wallMs)} · ${tokensShort(tokenSum(s.tokens))} tokens · ${money(s.cost)}`;
/** A release's: "3 tasks · 1h 20m (55m active) · 30.2M tokens · $12" (+ " · 1 cost unknown"). */
export function totalsLine(t: StatsTotals) {
  const parts = [`${t.tasks} ${t.tasks === 1 ? 'task' : 'tasks'}`, `${duration(t.wallMs)} (${duration(t.activeMs)} active)`, `${tokensShort(tokenSum(t.tokens))} tokens`];
  if (t.tasks > t.costUnknown) parts.push(money(t.cost) + (t.costUnknown ? '+' : ''));
  if (t.costUnknown) parts.push(`${t.costUnknown} cost unknown`);
  return parts.join(' · ');
}
/** "claude-opus-5-5" → "Opus 5.5". */
export const modelName = (id: string) => {
  const m = /^claude-([a-z]+)-(\d+)(?:-(\d+))?$/.exec(id);
  return m ? `${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}${m[3] ? '.' + m[3] : ''}` : id;
};
