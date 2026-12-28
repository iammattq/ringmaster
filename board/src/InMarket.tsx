// In-market (T820, the T786 study's section 9.1; T1083 its words): what other projects reported about Ringmaster, by the
// release they were on. What needs the designer first, then each release's, one row for the reports with the same cluster
// key. A row opens its report: beside the list on the desktop, in its place on the phone. The list is GET /api/feedback
// (core/board/feedback.mjs): checked fields alone, and each report's `actions` are what can be pressed. `who` and `says`,
// the first line and where it stands, are the server's sentences, so the iPhone app has the same ones. They and the rest of
// the page read to someone who knows none of our words: those are under the closed Details.
//
// A report's own words are another agent's text. They are asked for with the page's key, when the designer opens a report
// with no summary to read instead, or presses Show their words; drawn as plain text inside a marked quote, and dropped when
// the report closes. Nothing else here is theirs.
import { Button, EmptyState, Menu, Notice, Tag, TextArea } from '@levain/ui-react';
import { Check, ChevronDown, ChevronLeft } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { BoardState, FeedbackAct, FeedbackQuote, FeedbackReport } from '../../core/types';
import { feedbackQuote, feedbackReports } from './api';
import { faint, muted } from './items';
import { VIEW_NAMES } from './ly1/pageTitle';
import { day, dayTime } from './time';

/** The most characters the designer's own sentence takes: core/feedback-sort.mjs MAX_PROSE, which the server checks. */
export const WORDS_MAX = 300;

/** The two choices, and what is behind More (core/board/feedback.mjs ACTIONS). */
const TASK = 'Make it a task', DISMISS = 'Dismiss';
const MORE: { act: FeedbackAct; name: string; does: string }[] = [
  { act: 'release', name: 'Try the summary again', does: 'Its short summary is written again. Your workers can see it if that works.' },
  { act: 'discovery', name: 'Save as an idea', does: 'Starts an idea from the summary, to talk through first.' },
  { act: 'not-a-bug', name: 'Not a bug', does: 'It works as it should. Puts it away.' },
];
/** The same press when a rule stopped its words from being sent to the summary writer: it sends them, so it says that. */
const ANYWAY = { name: 'Write its summary anyway', does: 'Sends its words, with what was found in them, to the summary writer.' };
const ruled = (r: FeedbackReport) => !!r.held?.some(h => h.rule !== 'sorter' && h.rule !== 'unsorted');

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
    if (waits(r)) continue;
    const at = r.release ?? '', key = r.sorted?.clusterKey || r.id;
    const clusters = releases.get(at) ?? new Map<string, Cluster>();
    releases.set(at, clusters);
    clusters.set(key, { key, reports: [...(clusters.get(key)?.reports ?? []), r] });
  }
  const live = (c: Cluster) => Number(c.reports.some(open));
  return {
    held: all.filter(waits),
    releases: [...releases].sort((a, b) => byRelease(a[0], b[0])).map(([release, m]) => {
      // within a cluster too, the ones still new first
      const clusters = [...m.values()].map(c => ({ ...c, reports: [...c.reports.filter(open), ...c.reports.filter(r => !open(r))] }));
      clusters.sort((a, b) => live(b) - live(a) || b.reports.length - a.reports.length || num(b.reports[0]!) - num(a.reports[0]!));
      return { release, count: clusters.reduce((n, c) => n + c.reports.length, 0), clusters };
    }),
  };
}

/** What became of it, on its row: nothing for one that still waits (its section says so). */
const STATUS: Record<FeedbackReport['status'], string> = { sorting: 'Its summary is being written', held: '', new: 'New', dropped: 'Dismissed', 'not-a-bug': 'Not a bug', discovery: 'Saved as an idea', carded: 'A task now' };
const stateOf = (r: FeedbackReport) => (r.decide ? 'A question about it waits in For you' : r.card ? `Task ${r.card}` : STATUS[r.status]);
/** Its row's words: the summary, or who wants what ("Sundial's PM asked for a change"; the page is about Ringmaster). */
const titleOf = (r: FeedbackReport) => r.sorted?.summary ?? r.who.replace(/ (to|with) Ringmaster$/, '');
const waits = (r: FeedbackReport) => r.status === 'held' || r.status === 'sorting';
const reportsWord = (n: number) => (n === 1 ? 'report' : 'reports');
/** An area as words: the list has them as `pc-jobs`. */
const areaOf = (r: FeedbackReport) => r.sorted?.area.replace(/-/g, ' ');

const TAG = { bug: { variant: 'error', name: 'Problem' }, request: { variant: 'info', name: 'Change' } } as const;
function Kind({ r }: { r: FeedbackReport }) {
  const t = TAG[r.kind];
  return <Tag size="sm" variant={t.variant} className="shrink-0 px-xs py-3xs">{t.name}</Tag>;
}

function Row({ reports, selected, onOpen }: { reports: FeedbackReport[]; selected: boolean; onOpen: (id: string) => void }) {
  const r = reports[0]!, n = reports.length, settled = !reports.some(x => open(x) || waits(x));
  const froms = [...new Set(reports.map(x => x.project))].join(', '), states = [...new Set(reports.map(stateOf))].filter(Boolean).join(' · ');
  return (
    <li>
      <button type="button" data-report-row={r.id} data-settled={settled || undefined} aria-current={selected || undefined} onClick={() => onOpen(r.id)} className="rm-market-row">
        <span className="min-w-0 flex-1 flex flex-col gap-3xs">
          <span className="type-body-sm rm-market-title">{titleOf(r)}</span>
          <span className={'type-caption block ' + muted}>{[n > 1 && `${n} reports`, r.sorted && `From ${froms}`, n === 1 && (r.sorted ? day(r.at) : dayTime(r.at)), states].filter(Boolean).join(' · ')}</span>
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
/** The reporter's words: asked for at once when `now` (there is no summary to read instead), else on the press. */
function Quote({ r, now }: { r: FeedbackReport; now: boolean }) {
  const [got, setGot] = useState<FeedbackQuote | string | 'reading' | null>(null);
  const alive = useRef(true), pressed = useRef(false), words = useRef<HTMLQuoteElement>(null);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  // the button pressed is gone once they show: focus goes to them, and stays put when they came by themselves
  useEffect(() => { if (pressed.current) words.current?.focus({ preventScroll: true }); }, [got]);
  const show = () => {
    setGot('reading');
    feedbackQuote(r.id).then(q => { if (alive.current) setGot(q); }, () => { if (alive.current) setGot("Their words couldn't be read. Try again."); });
  };
  const wanted = useRef(show);
  wanted.current = show;
  useEffect(() => { if (now) wanted.current(); }, [now]);
  if (got && typeof got === 'object') return (
    <Part name="Their words">
      <blockquote ref={words} tabIndex={-1} data-quote={r.id} className="rm-market-quote">
        <p className={'type-caption m-0 ' + muted}><b className="font-medium! text-[var(--color-text-default)]">Quote</b> · from {got.from}. Only you can see this.</p>
        {FIELD.filter(([k]) => got.words[k]).map(([k, name]) => (
          <div key={k}><span className={'type-caption block ' + faint}>{name}</span><p className="type-body-sm m-0 whitespace-pre-wrap [overflow-wrap:anywhere]">{got.words[k]}</p></div>
        ))}
      </blockquote>
    </Part>
  );
  return (
    <Part name="Their words">
      {got && got !== 'reading' && <Notice tone="error">{got}</Notice>}
      <Button size="sm" variant="outline" className="self-start" data-show-quote onClick={() => { pressed.current = true; show(); }} disabled={got === 'reading'}>{got === 'reading' ? 'Reading…' : 'Show their words'}</Button>
    </Part>
  );
}

/** Whether the box is being written in. Leaving it by a press counts once that press is over: the box goes then, and the
 *  buttons under it move, which mid-press would take the button from under the finger. (`mouse*` too: a tap's come after
 *  its pointer's.) */
function useTyping(): [boolean, (on: boolean) => void, () => void] {
  const [typing, setTyping] = useState(false);
  const pressing = useRef(false), leaving = useRef(false);
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    const down = () => { clearTimeout(t); pressing.current = true; };
    // after the click, which comes right behind the release
    const up = () => { clearTimeout(t); t = setTimeout(() => { pressing.current = false; if (leaving.current) { leaving.current = false; setTyping(false); } }); };
    const on = [['pointerdown', down], ['mousedown', down], ['pointerup', up], ['mouseup', up], ['pointercancel', up]] as const;
    for (const [e, f] of on) document.addEventListener(e, f, true);
    return () => { clearTimeout(t); for (const [e, f] of on) document.removeEventListener(e, f, true); };
  }, []);
  const set = (to: boolean) => { leaving.current = false; setTyping(to); };
  return [typing, set, () => { if (pressing.current) leaving.current = true; else setTyping(false); }];
}

type Act = (id: string, act: FeedbackAct, text?: string, shown?: string) => Promise<{ ok: boolean; error?: string }>;
/** The two choices, and the rest behind More. With a summary, Make it a task queues that summary; without one it takes the
 *  designer's own sentence, since the report's words are kept from their workers. */
function Actions({ r, act, phone }: { r: FeedbackReport; act: Act; phone: boolean }) {
  const [text, setText] = useState('');
  const [typing, setTyping, left] = useTyping();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const can = (a: FeedbackAct) => r.actions.includes(a), size = phone ? 'md' : 'sm', length = text.trim().length;
  // a summary can come in while the designer writes: their sentence stays, and is what goes; the box stays
  // too while they are in it, so one emptied to start over isn't taken away
  const summary = text || typing ? undefined : r.sorted?.summary;
  if (!r.actions.length) return null;
  const go = async (how: FeedbackAct, words?: string, shown?: string) => {
    setBusy(true); setError('');
    const done = await act(r.id, how, words, shown);
    setBusy(false);
    if (done.ok) { setText(''); setTyping(false); } else setError(done.error ?? "That didn't reach the board. Try again.");
  };
  const more = MORE.filter(a => can(a.act)).map(a => (a.act === 'release' && ruled(r) ? { ...a, ...ANYWAY } : a));
  return (
    <form className="flex flex-col gap-sm" data-report-actions onSubmit={e => { e.preventDefault(); if (summary) void go('task', undefined, summary); else if (length && length <= WORDS_MAX) void go('task', text.trim()); }}>
      {!summary && <TextArea label="What should change? In your words" rows={3} value={text} onChange={e => setText(e.target.value)} onFocus={() => setTyping(true)} onBlur={left} disabled={busy}
        helperText={`Your workers read this. Leave out links, file names, commands and card numbers.${length > WORDS_MAX - 60 ? ` ${length} of ${WORDS_MAX} characters.` : ''}`} />}
      {error && <Notice tone="error">{error}</Notice>}
      <div className="rm-market-choices flex flex-wrap gap-xs" data-phone={phone || undefined}>
        {can('task') && <Button type="submit" size={size} variant="primary" data-act="task" disabled={busy || (!summary && (!length || length > WORDS_MAX))}>{TASK}</Button>}
        {can('drop') && <Button size={size} variant="outline" data-act="drop" disabled={busy} onClick={() => void go('drop')}>{DISMISS}</Button>}
        {more.length > 0 && (
          <Menu label="More" value="" onSelect={v => void go(v as FeedbackAct)} placement="top" align="end" sideOffset={6} className="rm-market-more"
            items={more.map(a => ({ value: a.act, label: <span className="rm-market-does" data-more={a.act}><span>{a.name}</span><span className="type-caption">{a.does}</span></span> }))}
            trigger={p => <Button {...p} type="button" size={size} variant="ghost" disabled={busy} data-act="more">More<ChevronDown size={14} aria-hidden /></Button>} />
        )}
      </div>
    </form>
  );
}

/** What only someone who works on Ringmaster needs, closed: its number, where it came from, and what the board looked up. */
function Details({ r }: { r: FeedbackReport }) {
  const s = r.sorted, field = (f: string) => FIELD.find(([k]) => k === f)?.[1];
  return (
    <details className="rm-market-facts type-body-sm" data-details>
      <summary className={muted}>Details</summary>
      <div className="flex flex-col gap-sm pt-xs">
        <dl className={FACTS}>
          <Fact name="Report">{r.id}, {dayTime(r.at)}</Fact>
          <Fact name="Version">{r.release ?? 'not named'}{r.commit && <> <code className="text-[12px]">{r.commit}</code></>}</Fact>
          {s && <Fact name="Area">{areaOf(r)}</Fact>}
          {s?.ask && <Fact name="Asks for">{s.ask}</Fact>}
          {s?.causeGuess && <Fact name="Likely cause">{s.causeGuess} <span className={faint}>(a guess)</span></Fact>}
          {r.held?.map((h, i) => <Fact key={i} name="Held for">{h.words}{field(h.field) && <span className={muted}> (in “{field(h.field)}”)</span>}</Fact>)}
          {r.failed && <Fact name="Summary check">{r.failed}</Fact>}
        </dl>
        {(r.evidence.length > 0 || r.unchecked > 0) && (
          <ul className="m-0 list-none flex flex-col gap-2xs p-0" data-evidence aria-label="What it names">
            {r.evidence.map((e, i) => (
              <li key={i} className="flex items-baseline gap-xs">
                <Check aria-label="Found" className="size-3 shrink-0 self-center text-[var(--color-success)]" />
                <span className={'w-[64px] shrink-0 ' + muted}>{e.kind}</span>
                <span className="min-w-0 [overflow-wrap:anywhere]"><code className="text-[12px]">{e.value}</code>{e.where && <span className={faint}> {e.where}</span>}</span>
              </li>
            ))}
            {r.unchecked > 0 && <li className={'type-caption ' + faint}>{r.unchecked} more {r.unchecked === 1 ? 'thing it names wasn’t' : 'things it names weren’t'} found.</li>}
          </ul>
        )}
      </div>
    </details>
  );
}

/** One report. `others`: its cluster's, itself among them, to go between. */
function Detail({ r, others, act, phone, onOpen }: { r: FeedbackReport; others: FeedbackReport[]; act: Act; phone: boolean; onOpen: (id: string) => void }) {
  const s = r.sorted;
  return (
    <article data-report={r.id} className={'flex flex-col gap-md' + (phone ? '' : ' rm-market-detail')}>
      <header className="flex flex-col gap-2xs">
        <h2 className="type-body m-0 font-medium! [overflow-wrap:anywhere]">{r.who}</h2>
        {s && <p className="type-body m-0 [overflow-wrap:anywhere]" data-summary>{s.summary}</p>}
        {/* what an action did shows here, and is read out */}
        <p aria-live="polite" className={'type-body-sm m-0 empty:hidden ' + muted} data-says>{r.says}</p>
        {others.length > 1 && (
          <div role="group" aria-label="The same thing from others" className="flex flex-wrap items-center gap-2xs pt-3xs">
            <span className={'type-caption ' + muted}>{others.length} reports of this</span>
            {others.map((o, i) => <Button key={o.id} size="xs" variant={o.id === r.id ? 'secondary' : 'ghost'} aria-pressed={o.id === r.id} aria-label={`Report ${i + 1} of ${others.length}, from ${o.project}`} onClick={() => onOpen(o.id)}>{i + 1}</Button>)}
          </div>
        )}
      </header>
      <Quote r={r} now={!s && r.actions.length > 0} />
      <Actions r={r} act={act} phone={phone} />
      <Details r={r} />
    </article>
  );
}

/** `asked`: the report its For you item was pressed to open. */
export function InMarket({ state, act, phone, asked }: { state: BoardState; act: Act; phone: boolean; asked?: { id: string } }) {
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
  const doAct: Act = async (id, how, text, shown) => { setPicked(id); const done = await act(id, how, text, shown); await load(); return done; };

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
  useLayoutEffect(() => {
    if (!asked) return;
    // on the phone, Back goes to its row, and it opens at its top though another was open
    cameFrom.current = asked.id; listAt.current = 0;
    if (phone) window.scrollTo({ top: 0, behavior: 'instant' });
    setPicked(asked.id);
  }, [asked]);
  const pick = (id: string) => { if (phone && !shown) { listAt.current = window.scrollY; cameFrom.current = id; } setPicked(id); };

  const failed = error && <Notice tone="error" action={<Button size="xs" variant="ghost" onClick={() => void load()}>Try again</Button>}>The reports couldn’t be read.</Notice>;
  if (!reports?.length && failed) return failed;
  if (!reports) return <p className={'type-body-sm m-0 ' + muted} role="status">Reading the reports…</p>;
  if (!reports.length) return <EmptyState minHeight={160} message={<>No reports yet. Your projects’ PMs send bugs and wishes about Ringmaster here.</>} />;

  const detail = shown && <Detail key={shown.id} r={shown} others={mates} act={doAct} phone={phone} onOpen={pick} />;
  if (opened) return (
    <div className="flex flex-col gap-xs" data-in-market="report">
      {/* focus lands here as the page opens: after a tap that would leave it filled in, as if pressed */}
      <Button size="md" variant="ghost" className="-ml-xs self-start focus:not-focus-visible:bg-transparent" data-market-back onClick={() => setPicked(null)}><ChevronLeft aria-hidden className="size-4" />{VIEW_NAMES.market}</Button>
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
        <p className={'type-body-sm m-0 ' + muted} data-market-what>Bugs and wishes about Ringmaster from your projects’ PMs.</p>
        {held.length > 0 && section('held', 'Needs you first', 'Your workers can’t see these until you say what should change.', held.map(r => [r]))}
        {releases.map(r => section(r.release || 'none', r.release || 'No version named', `${r.count} ${reportsWord(r.count)}`, r.clusters.map(c => c.reports)))}
      </div>
      {!phone && detail}
    </div>
  );
}
