// The Metrics view (T182, the T177 plan's "The screen (M6)"): the latest release's eight tiles (the suite's T340's, cards per
// day, PM turns and tokens T461's), and the replay test's line (T461), each tile with its change
// since the release before and its sparkline across releases; the latest release's breakages by area, each opening
// its card; the ledger split as two small bars. Read only from the snapshots on the state (model.ts); a field the
// snapshot left partial reads "not recorded yet", never a guess. Built as Releases is: its Stat strip, its headings, its dialog.
import { SegmentedControl, StatusCardDialog } from '@levain/ui-react';
import { useState } from 'react';
import type { BoardState, DoneLine, MetricsSnapshot } from '../../../core/types';
import { CardStats } from '../Completed';
import { DialogBody } from '../dialog';
import { faint, muted } from '../items';
import { StatusLabel } from '../ly1/status';
import { day } from '../time';
import { Month } from './Month';
import { areasOf, changeWords, ledgerOf, NOT_RECORDED, replayLine, SMALL, sparkline, tilesOf, type Area, type LedgerBar, type Point, type Tile } from './model';

/** The sparkline's box, in px: fixed, so its dots stay round (a stretched viewBox would draw ovals). */
const W = 120, H = 28;

function Spark({ points, label, say = String }: { points: Point[]; label: string; say?: (n: number) => string }) {
  const { dots, segments } = sparkline(points, W, H);
  const last = dots.at(-1);
  const said = points.map(p => `${p.version} ${p.value === null ? 'unknown' : say(p.value)}`).join(', ');
  return (
    <svg data-spark={dots.length ? '' : 'empty'} width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${label} across releases: ${said}`} className="block overflow-visible">
      {segments.map((s, i) => (
        <line key={i} data-dashed={s.dashed || undefined} x1={s.x1} y1={s.y1} x2={s.x2} y2={s.y2} stroke="var(--color-text-muted)" strokeWidth={1.25}
          strokeDasharray={s.dashed ? '2 2.5' : undefined} strokeLinecap="round" opacity={s.dashed ? 0.7 : 1} />
      ))}
      {dots.map(d => (
        <circle key={d.version} data-hollow={d.hollow || undefined} cx={d.x} cy={d.y} r={d === last ? 2.75 : 2.25}
          fill={d.hollow ? 'var(--color-surface-canvas)' : d === last ? 'var(--color-text-link)' : 'var(--color-text-muted)'}
          stroke={d === last ? 'var(--color-text-link)' : 'var(--color-text-muted)'} strokeWidth={d.hollow ? 1.25 : 0}>
          <title>{`${d.version}: ${say(d.value)}${d.hollow ? ` (under ${SMALL} cards)` : ''}`}</title>
        </circle>
      ))}
    </svg>
  );
}

function TileView({ t }: { t: Tile }) {
  return (
    <div data-tile={t.key} className="min-w-0 space-y-3xs">
      <p className="type-heading-4 tabular-nums">{t.value === null ? <span className={'type-caption ' + faint}>{NOT_RECORDED}</span> : t.format(t.value)}</p>
      <p className={'type-caption ' + muted}>{t.label}</p>
      {/* no value: "not recorded yet" said once, in its place; the change line stays, empty, so the sparklines line up */}
      <p data-change className={'type-caption tabular-nums ' + faint}>{t.value === null ? '\u00a0' : changeWords(t.change, t.format)}</p>
      <div className="pt-2xs"><Spark points={t.points} label={t.label} say={t.say} /></div>
    </div>
  );
}

/** A section's head, as Releases' (Completed.tsx Heading): the small label over a hairline. */
const Head = ({ title, aside }: { title: string; aside?: string }) => (
  <h3 className="type-label flex flex-wrap items-baseline gap-x-2xs border-b border-[var(--color-border-subtle)] pb-3xs">
    <span>{title}</span>{aside && <span className={'type-caption tabular-nums ' + faint}>{aside}</span>}
  </h3>
);

const n = (v: number | null, word: string) => (v === null ? `${word}s ${NOT_RECORDED}` : `${v} ${word}${v === 1 ? '' : 's'}`);
const AREA: Record<string, string> = { harness: 'Harness', board: 'Board' };

function Breakages({ areas, onOpen, has }: { areas: Area[]; onOpen: (code: string) => void; has: (code: string) => boolean }) {
  return (
    <div className="grid gap-md sm:grid-cols-2">
      {areas.map(a => (
        <div key={a.area} data-area={a.area} className="min-w-0 space-y-2xs">
          <p className="type-body-sm m-0 flex flex-wrap items-baseline gap-x-2xs">
            <span className="font-medium">{AREA[a.area] ?? a.area}</span>
            <span className={'type-caption tabular-nums ' + muted}>{n(a.repairs, 'repair')} · {n(a.incidents, 'incident')}</span>
          </p>
          {a.items.length ? (
            <ul className="type-body-sm m-0 list-none space-y-3xs p-0">
              {a.items.map(it => (
                <li key={it.text}>
                  {it.code && has(it.code)
                    ? <button type="button" data-breakage={it.code} onClick={() => onOpen(it.code!)} className="text-left text-[var(--color-text-link)] underline-offset-2 hover:underline">{it.text}</button>
                    : <span data-breakage-plain>{it.text}</span>}
                </li>
              ))}
            </ul>
          ) : <p className={'type-caption m-0 ' + faint}>None</p>}
        </div>
      ))}
    </div>
  );
}

/** The ledger's three parts: with the PM's rec, against it, the designer's own words; told apart by tone and by words. */
const PARTS = [
  { key: 'with', word: 'with', color: 'var(--color-text-link)' },
  { key: 'against', word: 'against', color: 'var(--rm-amber)' },
  { key: 'own', word: 'own', color: 'var(--color-text-faint, var(--color-text-muted))' },
] as const;

function Ledger({ bars }: { bars: LedgerBar[] }) {
  return (
    <div className="grid gap-md sm:grid-cols-2">
      {bars.map(b => (
        <div key={b.label} data-ledger={b.label.toLowerCase()} className="min-w-0 space-y-2xs">
          <p className="type-body-sm m-0 flex flex-wrap items-baseline justify-between gap-x-sm">
            <span className="font-medium">{b.label}</span>
            <span className={'type-caption tabular-nums ' + muted}>
              {b.split ? PARTS.map(p => `${b.split![p.key]} ${p.word}`).join(' · ') : '—'}
            </span>
          </p>
          <div aria-hidden className="flex h-2 w-full gap-px overflow-hidden rounded-full bg-[var(--color-border-subtle)]">
            {b.split && b.total > 0 && PARTS.filter(p => b.split![p.key] > 0).map(p => (
              <span key={p.key} data-part={p.key} style={{ flexGrow: b.split![p.key], background: p.color }} className="h-full basis-0" />
            ))}
          </div>
        </div>
      ))}
      <p className={'type-caption m-0 flex flex-wrap gap-x-sm sm:col-span-2 ' + faint}>
        {PARTS.map(p => <span key={p.key} className="inline-flex items-center gap-3xs"><span aria-hidden className="inline-block size-2 rounded-full" style={{ background: p.color }} />{p.word === 'own' ? 'your own words' : p.word + ' the PM’s rec'}</span>)}
      </p>
    </div>
  );
}

type View = 'releases' | 'month';
/** `?metrics=month` opens Month (T471). */
const viewOf = (): View => (typeof location !== 'undefined' && new URLSearchParams(location.search).get('metrics') === 'month' ? 'month' : 'releases');

/** Metrics: Releases (each release's snapshot) or Month (the trailing 30 days from the daily rows, T471). */
export function Metrics(props: { list: MetricsSnapshot[]; lines: DoneLine[]; evals?: BoardState['evals'] }) {
  const [view, setView] = useState<View>(viewOf);
  return (
    <div className="space-y-md">
      <SegmentedControl id="metrics-view" aria-label="Metrics" size="sm" value={view} onChange={v => setView(v as View)}
        options={[{ label: 'Releases', value: 'releases' }, { label: 'Month', value: 'month' }]} />
      {view === 'month' ? <Month /> : <ReleaseMetrics {...props} />}
    </div>
  );
}

function ReleaseMetrics({ list, lines, evals }: { list: MetricsSnapshot[]; lines: DoneLine[]; evals?: BoardState['evals'] }) {
  const latest = list.at(-1);
  const [open, setOpen] = useState<string | null>(null);
  // the dialog keeps the last card it showed while it closes
  const [shown, setShown] = useState<string | null>(null);
  // a breakage's card: its done line, the one in this release first (a code can be reused in an old line)
  const lineOf = (code: string | null) => (code ? lines.find(l => l.id === code && l.release === latest?.version) ?? lines.find(l => l.id === code) : undefined);
  const line = lineOf(shown);
  const replay = replayLine(evals);
  if (!latest) return <p className={'type-body-sm ' + muted}>No release has metrics yet. Each release writes them when it's tagged.</p>;
  return (
    <div className="space-y-lg" data-metrics={latest.version}>
      <section className="space-y-sm">
        <Head title={`Latest release, ${latest.version}`} aside={[latest.to && day(latest.to), latest.cards.merged !== null && latest.cards.merged < SMALL ? `under ${SMALL} cards` : ''].filter(Boolean).join(' · ')} />
        <div className="grid grid-cols-2 gap-x-sm gap-y-md sm:grid-cols-3 md:grid-cols-4">
          {tilesOf(list).map(t => <TileView key={t.key} t={t} />)}
        </div>
        <p className={'type-caption m-0 ' + faint}>
          Trends across {list.length} releases, {list[0]!.version} to {latest.version}. A dashed line crosses releases the data couldn’t fill; a hollow point is a release under {SMALL} cards.
        </p>
        {replay && <p data-replay className={'type-body-sm m-0 tabular-nums ' + muted}>{replay}</p>}
      </section>
      <section className="space-y-sm">
        <Head title="Breakages" aside={latest.version} />
        <Breakages areas={areasOf(latest)} has={c => !!lineOf(c)} onOpen={c => { setOpen(c); setShown(c); }} />
      </section>
      <section className="space-y-sm">
        <Head title="Your answers against the PM’s rec" aside={latest.version} />
        <Ledger bars={ledgerOf(latest)} />
      </section>
      {line && (
        <StatusCardDialog id={'metrics-' + shown} open={open === shown} onClose={() => setOpen(null)} number={[...new Set([line.id, line.stats?.id].filter(Boolean))].join(' · ')}
          kind={{ label: <StatusLabel status="done" /> }} title={line.text}>
          <DialogBody>
            {/* the card's time, active time, cost and release: no tokens on this screen (the plan keeps raw tokens off it) */}
            <div className="type-body-sm space-y-sm">
              {line.stats && <CardStats s={line.stats} />}
              <p className={'m-0 ' + muted}>{line.release ? `Released in ${line.release}.` : 'Not released yet.'}</p>
            </div>
          </DialogBody>
        </StatusCardDialog>
      )}
    </div>
  );
}
