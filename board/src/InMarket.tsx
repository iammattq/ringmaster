// In-market (T820, the T786 study's section 9.1): what other projects reported about Ringmaster, by the release they were
// on. Held reports first, then each release's, one row for the reports with the same cluster key. A row opens its report:
// beside the list on the desktop, in its place on the phone. The list is GET /api/feedback (core/board/feedback.mjs):
// checked fields alone, and each report's `actions` are its buttons.
//
// A report's own words are another agent's text. They are asked for only when the designer presses Show their words, drawn as
// plain text inside a marked quote, and dropped when the report closes; nothing else here is theirs.
import { Button, EmptyState, Notice, Tag, TextArea } from '@levain/ui-react';
import { Check, ChevronLeft } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import type { BoardState, FeedbackAct, FeedbackQuote, FeedbackReport } from '../../core/types';
import { feedbackQuote, feedbackReports } from './api';
import { faint, muted } from './items';
import { VIEW_NAMES } from './ly1/pageTitle';
import { day } from './time';

/** The most characters In my words takes: core/feedback-sort.mjs MAX_PROSE, which the server checks. */
export const WORDS_MAX = 300;

/** Each action's button and what it does (core/board/feedback.mjs ACTIONS), the one to reach for first. */
const ACTS: { act: FeedbackAct; name: string; does: string }[] = [
  { act: 'card', name: 'Queue as a card', does: 'You get a decide: make it a card, or leave it.' },
  { act: 'words', name: 'In my words', does: 'You write the summary. The report counts as new, with your words in place of theirs.' },
  { act: 'release', name: 'Release', does: 'It is sorted like any other report. It is held again if its summary fails the checks.' },
  { act: 'discovery', name: 'Send to Discovery', does: 'It is marked for Discovery and settled here.' },
  { act: 'not-a-bug', name: 'Not a bug', does: 'It is settled: this works as it should.' },
  { act: 'drop', name: 'Drop', does: 'It is settled and nothing more is done with it.' },
];

export type Cluster = { key: string; reports: FeedbackReport[] };
export type ReleaseGroup = { release: string; count: number; clusters: Cluster[] };
const open = (r: FeedbackReport) => r.status === 'new';
const num = (r: FeedbackReport) => Number(r.id.slice(2));
/** Newest release first; reports that name none are last. */
const byRelease = (a: string, b: string) => (!a || !b ? (a ? -1 : b ? 1 : 0) : b.localeCompare(a, 'en', { numeric: true }));

/** The list as it is drawn: the held reports (and those being sorted), then each release's clusters. A cluster is the reports
 *  of one release with exactly the same key; a report with none is its own. One with something still new comes before the
 *  settled ones, then the most reported, then the newest. */
export function listOf(reports: FeedbackReport[]): { held: FeedbackReport[]; releases: ReleaseGroup[] } {
  const all = [...reports].sort((a, b) => num(b) - num(a));
  const releases = new Map<string, Map<string, Cluster>>();
  for (const r of all) {
    if (r.status === 'held' || r.status === 'sorting') continue;
    const at = r.release ?? '', key = r.sorted?.clusterKey || r.id;
    const clusters = releases.get(at) ?? new Map<string, Cluster>();
    releases.set(at, clusters);
    clusters.set(key, { key, reports: [...(clusters.get(key)?.reports ?? []), r] });
  }
  const live = (c: Cluster) => Number(c.reports.some(open));
  return {
    held: all.filter(r => r.status === 'held' || r.status === 'sorting'),
    releases: [...releases].sort((a, b) => byRelease(a[0], b[0])).map(([release, m]) => {
      // within a cluster too, the ones still new first
      const clusters = [...m.values()].map(c => ({ ...c, reports: [...c.reports.filter(open), ...c.reports.filter(r => !open(r))] }));
      clusters.sort((a, b) => live(b) - live(a) || b.reports.length - a.reports.length || num(b.reports[0]!) - num(a.reports[0]!));
      return { release, count: clusters.reduce((n, c) => n + c.reports.length, 0), clusters };
    }),
  };
}

const STATUS: Record<FeedbackReport['status'], string> = { sorting: 'Being sorted', held: 'Held', new: 'New', dropped: 'Dropped', 'not-a-bug': 'Not a bug', discovery: 'In Discovery' };
const stateOf = (r: FeedbackReport) => (r.decide ? `${r.decide} waits for your answer` : STATUS[r.status]);
const titleOf = (r: FeedbackReport) => r.sorted?.summary ?? (r.status === 'held' ? 'Held report' : r.status === 'sorting' ? 'Its summary is being written' : 'No summary');
const reportsWord = (n: number) => (n === 1 ? 'report' : 'reports');
/** An area as words: the sorter's list has them as `pc-jobs`. */
const areaOf = (r: FeedbackReport) => r.sorted?.area.replace(/-/g, ' ');

const TAG = { held: { variant: 'caution', name: 'Held' }, sorting: { variant: 'muted', name: 'Sorting' }, bug: { variant: 'error', name: 'Bug' }, request: { variant: 'info', name: 'Request' } } as const;
function Kind({ r }: { r: FeedbackReport }) {
  const t = TAG[r.status === 'held' || r.status === 'sorting' ? r.status : r.kind];
  return <Tag size="sm" variant={t.variant} className="shrink-0 px-xs py-3xs">{t.name}</Tag>;
}

function Row({ reports, selected, onOpen }: { reports: FeedbackReport[]; selected: boolean; onOpen: (id: string) => void }) {
  const r = reports[0]!, n = reports.length, settled = !reports.some(x => open(x) || x.status === 'held' || x.status === 'sorting');
  const froms = [...new Set(reports.map(x => x.project))].join(', '), states = [...new Set(reports.map(stateOf))].join(' · ');
  return (
    <li>
      <button type="button" data-report-row={r.id} data-settled={settled || undefined} aria-current={selected || undefined} onClick={() => onOpen(r.id)} className="rm-market-row">
        <span className="rm-market-n"><b className="type-body font-medium! tabular-nums">{n}</b><span className={'type-caption ' + faint}>{reportsWord(n)}</span></span>
        <span className="min-w-0 flex-1 flex flex-col gap-3xs">
          <span className="type-body-sm rm-market-title">{titleOf(r)}</span>
          <span className={'type-caption block ' + muted}>{[areaOf(r), froms, n === 1 && r.id].filter(Boolean).join(' · ')}{states !== STATUS.held && <span className="ml-xs">{states}</span>}</span>
        </span>
        <Kind r={r} />
      </button>
    </li>
  );
}

function Part({ name, children }: { name: string; children: ReactNode }) {
  return <section className="flex flex-col gap-2xs"><h3 className={'type-caption m-0 font-medium! ' + muted}>{name}</h3>{children}</section>;
}
const FACTS = 'type-body-sm m-0 grid grid-cols-[minmax(84px,auto)_minmax(0,1fr)] gap-x-sm gap-y-2xs';
function Fact({ name, children }: { name: ReactNode; children: ReactNode }) {
  return <><dt className={muted}>{name}</dt><dd className="m-0 min-w-0 [overflow-wrap:anywhere]">{children}</dd></>;
}

const FIELD: [keyof FeedbackQuote['words'], string][] = [['text', 'What they said'], ['cmd', 'Command'], ['error', 'Error'], ['cause', 'Their guess at the cause'], ['ask', 'What they ask for'], ['repro', 'Steps']];
/** The reporter's words, asked for on the press. */
function Quote({ r }: { r: FeedbackReport }) {
  const [got, setGot] = useState<FeedbackQuote | string | 'reading' | null>(null);
  const alive = useRef(true), words = useRef<HTMLQuoteElement>(null);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  // the button is gone once they show: focus goes to them
  useEffect(() => { words.current?.focus({ preventScroll: true }); }, [got]);
  const show = () => {
    setGot('reading');
    feedbackQuote(r.id).then(q => { if (alive.current) setGot(q); }, () => { if (alive.current) setGot("Their words couldn't be read. Try again."); });
  };
  if (got && typeof got === 'object') return (
    <Part name="Their words">
      <blockquote ref={words} tabIndex={-1} data-quote={r.id} className="rm-market-quote">
        <p className={'type-caption m-0 ' + muted}><b className="font-medium! text-[var(--color-text-default)]">Quote</b> · from {got.from}, unchecked</p>
        {FIELD.filter(([k]) => got.words[k]).map(([k, name]) => (
          <div key={k}><span className={'type-caption block ' + faint}>{name}</span><p className="type-body-sm m-0 whitespace-pre-wrap [overflow-wrap:anywhere]">{got.words[k]}</p></div>
        ))}
      </blockquote>
    </Part>
  );
  return (
    <Part name="Their words">
      {got && got !== 'reading' && <Notice tone="error">{got}</Notice>}
      <Button size="sm" variant="outline" className="self-start" data-show-quote onClick={show} disabled={got === 'reading'}>{got === 'reading' ? 'Reading…' : 'Show their words'}</Button>
    </Part>
  );
}

type Act = (id: string, act: FeedbackAct, text?: string) => Promise<{ ok: boolean; error?: string }>;
function Actions({ r, act, phone }: { r: FeedbackReport; act: Act; phone: boolean }) {
  const [writing, setWriting] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const row = useRef<HTMLDivElement>(null);
  const cancel = () => { flushSync(() => { setWriting(false); setError(''); }); row.current?.querySelector<HTMLElement>('[data-act=words]')?.focus(); };
  const can = ACTS.filter(a => r.actions.includes(a.act)), size = phone ? 'md' : 'sm', length = text.trim().length;
  if (!can.length) return null;
  const go = async (how: FeedbackAct, words?: string) => {
    setBusy(true); setError('');
    const done = await act(r.id, how, words);
    setBusy(false);
    if (done.ok) { setWriting(false); setText(''); } else setError(done.error ?? "That didn't reach the board. Try again.");
  };
  return (
    <div ref={row} className="flex flex-col gap-sm" data-report-actions>
      {r.status === 'held' && (
        <Part name="What each button does"><dl className={FACTS}>{can.map(a => <Fact key={a.act} name={a.name}>{a.does}</Fact>)}</dl></Part>
      )}
      {error && <Notice tone="error">{error}</Notice>}
      {writing ? (
        <form className="flex flex-col gap-xs" onSubmit={e => { e.preventDefault(); void go('words', text.trim()); }}>
          <TextArea label="The report, in your words" rows={4} autoFocus value={text} onChange={e => setText(e.target.value)} disabled={busy}
            helperText={`Agents read this. No links, paths, commands or card IDs. ${length} of ${WORDS_MAX}.`} />
          <div className="flex flex-wrap gap-xs">
            <Button type="submit" size={size} variant="primary" disabled={busy || !length || length > WORDS_MAX}>Save my words</Button>
            <Button size={size} variant="ghost" onClick={cancel} disabled={busy}>Cancel</Button>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap gap-xs">
          {can.map((a, i) => (
            <Button key={a.act} size={size} variant={i ? 'outline' : 'primary'} data-act={a.act} disabled={busy}
              onClick={() => { if (a.act === 'words') { setError(''); setWriting(true); } else void go(a.act); }}>{a.name}{a.act === 'words' && '…'}</Button>
          ))}
        </div>
      )}
    </div>
  );
}

/** One report. `others`: its cluster's, itself among them, to go between. */
function Detail({ r, others, act, phone, onOpen }: { r: FeedbackReport; others: FeedbackReport[]; act: Act; phone: boolean; onOpen: (id: string) => void }) {
  const s = r.sorted;
  return (
    <article data-report={r.id} className={'flex flex-col gap-md' + (phone ? '' : ' rm-market-detail')}>
      <header className="flex flex-col gap-2xs">
        <p className={'type-caption m-0 flex flex-wrap items-center gap-xs ' + muted}><Kind r={r} /><span>{[r.id, areaOf(r), r.release ?? 'no release named'].filter(Boolean).join(' · ')}</span></p>
        <h2 className="type-body m-0 font-medium! [overflow-wrap:anywhere]">{titleOf(r)}</h2>
        {/* what an action did shows here, and is read out */}
        <p aria-live="polite" className={'type-caption m-0 ' + muted}>
          From {r.project}, {day(r.at)}.{s && (s.by === 'designer' ? ' The summary is yours.' : ' The summary is the sorter’s, not their words.')}
          {r.status !== 'held' && r.status !== 'sorting' && <> {stateOf(r)}.</>}
        </p>
        {others.length > 1 && (
          <div role="group" aria-label="The same report from others" className="flex flex-wrap gap-2xs pt-3xs">
            {others.map(o => <Button key={o.id} size="xs" variant={o.id === r.id ? 'secondary' : 'ghost'} aria-pressed={o.id === r.id} onClick={() => onOpen(o.id)}>{o.id}</Button>)}
          </div>
        )}
      </header>
      {r.status === 'held' && (
        <Part name="Why it is held">
          {r.held?.length
            ? <ul className="type-body-sm m-0 list-none flex flex-col gap-2xs p-0">{r.held.map((h, i) => <li key={i}>It has {h.words}{FIELD.some(([k]) => k === h.field) && <span className={muted}> (in “{FIELD.find(([k]) => k === h.field)![1]}”)</span>}.</li>)}</ul>
            : <p className={'type-body-sm m-0 ' + muted}>The reasons show once this page is connected.</p>}
        </Part>
      )}
      {(s?.ask || s?.causeGuess || r.failed) && (
        <dl className={FACTS}>
          {s?.ask && <Fact name="Asks for">{s.ask}</Fact>}
          {s?.causeGuess && <Fact name="Likely cause">{s.causeGuess} <span className={faint}>(a guess)</span></Fact>}
          {r.failed && <Fact name="Sorting">{r.failed}</Fact>}
        </dl>
      )}
      {(r.evidence.length > 0 || r.unchecked > 0 || r.commit) && (
        <Part name="Evidence, each checked by the board">
          <ul className="type-body-sm m-0 list-none flex flex-col gap-2xs p-0" data-evidence>
            {r.evidence.map((e, i) => (
              <li key={i} className="flex items-baseline gap-xs">
                <Check aria-label="Found" className="size-3 shrink-0 self-center text-[var(--color-success)]" />
                <span className={'w-[64px] shrink-0 ' + muted}>{e.kind}</span>
                <span className="min-w-0 [overflow-wrap:anywhere]"><code className="text-[12px]">{e.value}</code>{e.where && <span className={faint}> {e.where}</span>}</span>
              </li>
            ))}
            {r.unchecked > 0 && <li className={'type-caption ' + faint}>{r.unchecked} more {r.unchecked === 1 ? 'thing it names wasn’t' : 'things it names weren’t'} found.</li>}
          </ul>
        </Part>
      )}
      <Quote r={r} />
      <Actions r={r} act={act} phone={phone} />
    </article>
  );
}

export function InMarket({ state, act, phone }: { state: BoardState; act: Act; phone: boolean }) {
  const [reports, setReports] = useState<FeedbackReport[] | null>(null);
  const [error, setError] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  // the latest read wins; the board's state changes when a report is filed, sorted or settled, so each change reads again
  const reads = useRef(0);
  const load = useCallback(() => {
    const me = ++reads.current;
    return feedbackReports().then(got => { if (me === reads.current) { setReports(got); setError(false); } }, () => { if (me === reads.current) setError(true); });
  }, []);
  useEffect(() => { void load(); return () => { reads.current++; }; }, [state, load]);
  // the report acted on stays open, saying what became of it
  const doAct: Act = async (id, how, text) => { setPicked(id); const done = await act(id, how, text); await load(); return done; };

  const { held, releases } = listOf(reports ?? []);
  const clusters = releases.flatMap(r => r.clusters);
  // the desktop has a report beside the list from the start: the first one waiting
  const shown = reports?.find(r => r.id === picked) ?? (phone ? undefined : held[0] ?? clusters[0]?.reports[0]);
  const mates = clusters.find(c => c.reports.some(r => r.id === shown?.id))?.reports ?? [];

  // that one is kept as if picked: a report filed meanwhile never takes the place of the one being read or answered
  const keep = phone ? null : shown?.id ?? null;
  useLayoutEffect(() => { if (keep) setPicked(keep); }, [keep]);

  // the phone's report takes the list's place: it opens at its top, and the list comes back where it was
  const listAt = useRef(0), opened = phone && !!shown;
  const was = useRef(false), cameFrom = useRef('');
  useLayoutEffect(() => { window.scrollTo({ top: 0, behavior: 'instant' }); }, []);
  useLayoutEffect(() => {
    if (opened !== was.current) {
      // the control pressed is gone with its view: focus goes to the back link, and back to the report's row
      const to = opened ? '[data-market-back]' : `[data-report-row="${cameFrom.current}"]`;
      document.querySelector<HTMLElement>(`[data-in-market] ${to}`)?.focus({ preventScroll: true });
      window.scrollTo({ top: opened ? 0 : listAt.current, behavior: 'instant' });
    }
    was.current = opened;
  }, [opened]);
  const pick = (id: string) => { if (phone && !shown) { listAt.current = window.scrollY; cameFrom.current = id; } setPicked(id); };

  const failed = error && <Notice tone="error" action={<Button size="xs" variant="ghost" onClick={() => void load()}>Try again</Button>}>The reports couldn’t be read.</Notice>;
  if (!reports?.length && failed) return failed;
  if (!reports) return <p className={'type-body-sm m-0 ' + muted} role="status">Reading the reports…</p>;
  if (!reports.length) return <EmptyState minHeight={160} message={<>No reports yet. Other projects’ PMs file them with <code>ringmaster feedback</code>.</>} />;

  const detail = shown && <Detail key={shown.id} r={shown} others={mates} act={doAct} phone={phone} onOpen={pick} />;
  if (opened) return (
    <div className="flex flex-col gap-xs" data-in-market="report">
      <Button size="md" variant="ghost" className="-ml-xs self-start" data-market-back onClick={() => setPicked(null)}><ChevronLeft aria-hidden className="size-4" />{VIEW_NAMES.market}</Button>
      {failed}{detail}
    </div>
  );
  const section = (key: string, name: string, note: string, rows: FeedbackReport[][]) => (
    <section key={key} aria-label={name} className="flex flex-col gap-xs" data-market-group={key}>
      <h2 className="type-body m-0 flex flex-wrap items-baseline gap-x-xs font-medium!">{name}<span className={'type-caption font-normal! ' + muted}>{note}</span></h2>
      <ul className="m-0 list-none flex flex-col gap-xs p-0">{rows.map(c => <Row key={c[0]!.id} reports={c} selected={!phone && c.some(r => r.id === shown?.id)} onOpen={pick} />)}</ul>
    </section>
  );
  return (
    <div className="rm-market" data-in-market="list" data-phone={phone || undefined}>
      <div className="min-w-0 flex flex-col gap-md">
        {failed}
        {held.length > 0 && section('held', 'Held', 'Nobody but you can read these.', held.map(r => [r]))}
        {releases.map(r => section(r.release || 'none', r.release || 'No release named', `${r.count} ${reportsWord(r.count)}`, r.clusters.map(c => c.reports)))}
      </div>
      {!phone && detail}
    </div>
  );
}
