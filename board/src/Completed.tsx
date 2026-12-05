// Completed (D217): the work not yet released by default; earlier releases behind the filter. Stats at the top: how
// many releases, how often, and for each release its date, how many items and the days since the one before.
// Grouped on the server by BT1's method (a commit's first tag, else the release line above it).
// A line whose task has stats (T40) carries a quiet line under it (time, tokens, cost) and grows into a dialog with the
// rest; each release, and the lines not released yet, total them under the heading. Other lines are as they were.
// Under the totals, the designer's decisions answered in that window (T42), counted against the PM's recommendation; the
// line opens to the decisions themselves, each with its bucket quietly.
// Upcoming groups the lines not released yet by the PM's planned versions (T44, core/release.mjs): each version's lines
// with their kind (feature, fix, breaking), the work it still waits on, then the lines no version holds yet.
// Earlier releases carry each version's deploy (T170): Deploy on the newest tag when the project names a deploy command.
// Under the stats, with a dev repository (T321): PRs opened and merged, and releases, today, this week and this month.
// At the top (T406 step 4), a search of every past card: merged, closed or unqueued, by its code or its words, each row
// with its outcome, when, and why (the decision that merged it and its release; a close's or an unqueue's why). The
// cards come from /api/past at the first letter (once a page load); an empty search leaves the page as it was.
import { motion as motionFor } from '@levain/tokens';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger, Button, morphId, SegmentedControl, StatusCardDialog, TextInput } from '@levain/ui-react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Completed as Data, Decided, DecisionCounts, DoneLine, PastCard, Release, ReleaseKind, Releases, StatsTotals, TaskStats } from '../../core/types';
import { answerWords, bucketWords, decisionsLine } from './decisionText';
import { DialogBody } from './dialog';
import { CardChat, type CardAct, type ChatBrief } from './ly1/CardChat';
import { faint, muted } from './items';
import { DeployActions, GREEN } from './Release';
import { PrStats } from './pr';
import { StatusIcon, StatusLabel } from './ly1/status';
import { ThinkingMark } from './ly1/ThinkingMark';
import { duration, modelName, money, summary, tokenSum, tokensLong, totalsLine } from './statsText';
import { day } from './time';

function Stat({ value, label }: { value: string | number; label: string }) {
  return (
    <div className="min-w-0">
      <p className="type-heading-4 tabular-nums">{value}</p>
      <p className={'type-caption ' + muted}>{label}</p>
    </div>
  );
}

const lineKey = (l: DoneLine) => 'done-' + (l.id ?? l.text);
const clock = (iso: string) => new Date(iso).toLocaleTimeString('en-CA', { hour: '2-digit', minute: '2-digit', hour12: false });

/** A line with stats: a button that grows into its dialog (morph-not-swap), its place held while open. */
function StatsLine({ l, open, onOpen }: { l: DoneLine & { stats: TaskStats }; open: boolean; onOpen: () => void }) {
  const reduce = useReducedMotion();
  const slot = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number>();
  useLayoutEffect(() => { if (!open && slot.current) setHeight(slot.current.offsetHeight); });
  if (open) return <div style={{ height }} aria-hidden />;
  return (
    <motion.div ref={slot} layoutId={morphId(lineKey(l))} transition={motionFor('collapse', reduce)} role="button" tabIndex={0}
      aria-label={`${l.text}: ${summary(l.stats)}`} onClick={onOpen} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(); } }}
      className="-mx-2xs cursor-pointer rounded-[var(--radius-md)] px-2xs py-[2px] outline-none hover:bg-[var(--color-surface-section)] focus-visible:ring-2 focus-visible:ring-[var(--color-focus-ring,var(--color-accent))]">
      <span className="block">{l.text}</span>
      <span className={'type-caption block tabular-nums ' + muted}>{summary(l.stats)}</span>
    </motion.div>
  );
}

const KIND_WORD: Record<ReleaseKind, string> = { feature: 'Feature', fix: 'Fix', breaking: 'Breaking' };
/** A line's kind, quietly, in its own column: a breaking change in the board's amber (D-amber: not levain's caution;
 *  important, as levain's unlayered .type-caption sets a colour that beats a Tailwind utility). */
const KindMark = ({ kind }: { kind: ReleaseKind }) => (
  <span data-kind={kind} className={'type-caption w-14 shrink-0 pt-[2px] ' + (kind === 'breaking' ? 'text-[var(--rm-amber)]!' : faint)}>{KIND_WORD[kind]}</span>
);

function Lines({ lines, open, onOpen, kinds }: { lines: DoneLine[]; open: string | null; onOpen: (key: string) => void; kinds?: Map<string, ReleaseKind> }) {
  return (
    <ul className="space-y-3xs">
      {lines.map(l => (
        <li key={l.text} className="type-body-sm flex gap-xs">
          <span className={'type-caption w-8 shrink-0 pt-[2px] tabular-nums ' + faint}>{l.id}</span>
          {kinds?.has(l.text) && <KindMark kind={kinds.get(l.text)!} />}
          {l.stats
            ? <div className="min-w-0 flex-1"><StatsLine l={l as DoneLine & { stats: TaskStats }} open={open === lineKey(l)} onOpen={() => onOpen(lineKey(l))} /></div>
            : <span className="min-w-0">{kinds?.has(l.text) ? l.text.replace(/^\s*(Fix|Breaking):\s*/i, '') : l.text}</span>}
        </li>
      ))}
    </ul>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-sm border-b border-[var(--color-border-subtle)] py-3xs last:border-b-0">
      <dt className={muted}>{label}</dt>
      <dd className="text-right tabular-nums">{value}</dd>
    </div>
  );
}

/** A card's time, active time and cost, without its tokens (the Metrics view's breakage dialog shows only these, T182). */
export const CardStats = ({ s }: { s: TaskStats }) => (
  <dl>
    <Row label="Time" value={`${duration(s.wallMs)}, ${clock(s.from)} to ${clock(s.to)}`} />
    <Row label="Active" value={duration(s.activeMs)} />
    <Row label="Cost" value={s.cost === null ? 'Unknown' : money(s.cost)} />
  </dl>
);

/** A done line's stats, in full: time, tokens by kind, each model, cost, and where the numbers came from. */
function StatsBody({ s }: { s: TaskStats }) {
  const models = Object.entries(s.models);
  return (
    <div className="type-body-sm space-y-sm">
      <CardStats s={s} />
      <div>
        <p className={'type-caption pb-3xs ' + muted}>Tokens</p>
        <dl>
          <Row label="Input" value={tokensLong(s.tokens.input)} />
          <Row label="Output" value={tokensLong(s.tokens.output)} />
          <Row label="Cache write" value={tokensLong(s.tokens.cacheWrite)} />
          <Row label="Cache read" value={tokensLong(s.tokens.cacheRead)} />
          <Row label="Total" value={tokensLong(tokenSum(s.tokens))} />
        </dl>
      </div>
      <div>
        <p className={'type-caption pb-3xs ' + muted}>{models.length === 1 ? 'Model' : 'Models'}</p>
        <dl>{models.map(([id, m]) => <Row key={id} label={modelName(id)} value={`${tokensLong(tokenSum(m.tokens))} tokens · ${m.cost === null ? 'no price' : money(m.cost)}`} />)}</dl>
      </div>
      <p className={'type-caption ' + faint}>
        {s.members.join(', ')} · {s.sessions} {s.sessions === 1 ? 'session' : 'sessions'} · {s.source === 'backfill' ? 'backfilled' : 'kept at done'} ·
        {' '}estimated at the prices of {day(s.pricesAt)}{s.cost === null ? '; a model without a price leaves the cost unknown' : ''}{s.note ? `; ${s.note}` : ''}
      </p>
    </div>
  );
}

function Totals({ t }: { t?: StatsTotals }) {
  return t ? <p className={'type-caption tabular-nums ' + muted}>{totalsLine(t)}</p> : null;
}

/** A window's decisions: the counts as a quiet line that opens to each decision, newest first, its bucket under it. */
function Decisions({ c, list }: { c?: DecisionCounts; list: Decided[] }) {
  if (!c || !list.length) return null;
  return (
    <Accordion type="single" data-decisions>
      <AccordionItem value="decisions" className="border-b-0">
        <AccordionTrigger textSize="xs" className={'w-auto justify-start gap-3xs py-0 text-left tabular-nums ' + muted}>{decisionsLine(c)}</AccordionTrigger>
        <AccordionContent>
          <ul className="space-y-3xs pt-2xs">
            {[...list].reverse().map(d => (
              <li key={d.id} className="type-body-sm flex gap-xs text-[var(--color-text-default)]">
                <span className={'type-caption w-8 shrink-0 pt-[2px] tabular-nums ' + faint}>{d.id}</span>
                <span className="min-w-0 flex-1">
                  <span className="block">{d.title} — {answerWords(d.answer)}</span>
                  {d.bucket && <span className={'type-caption block ' + muted}>{bucketWords(d.bucket)}{d.bucket !== 'with' && d.rec ? ` · PM: ${d.rec}` : ''}</span>}
                </span>
              </li>
            ))}
          </ul>
        </AccordionContent>
      </AccordionItem>
    </Accordion>
  );
}

function Heading({ title, r }: { title: string; r?: Release }) {
  return (
    <h3 className="type-label flex flex-wrap items-baseline gap-x-2xs border-b border-[var(--color-border-subtle)] pb-3xs">
      {/* the page's glyph: completed, the closed ring with a check */}
      <StatusIcon status="done" decorative />
      <span>{title}</span>
      {r?.date && <span className={faint}>{day(r.date)}</span>}
      {r && r.gapDays !== null && <span className={faint}>· {r.gapDays === 0 ? 'same day as' : r.gapDays + (r.gapDays === 1 ? ' day after' : ' days after')} the one before</span>}
      <span className={'ml-auto tabular-nums ' + faint}>{r ? r.count : ''}</span>
    </h3>
  );
}

/** A planned version's heading, under Upcoming: its number, planned or ready to cut, how many lines, what it waits on. */
export function VersionHeading({ v, cut, onRelease }: { v: Releases['versions'][number]; cut?: Releases['cut']; onRelease?: () => void }) {
  // only the next version, cut at what has landed (T87, Releases.cut), gets Release: it opens the release dialog
  const mine = !!cut && cut.planned === v.version && !!onRelease;
  return (
    <h4 data-version={v.version} className="type-label flex flex-wrap items-center gap-x-2xs pt-2xs">
      <span className="tabular-nums">{v.version}</span>
      <span className={faint}>{v.go ? 'releasing' : v.status === 'ready' ? 'ready to cut' : 'planned'}</span>
      {v.pending.length > 0 && <span className={faint}>· waits on {v.pending.join(', ')}</span>}
      <span className={'ml-auto tabular-nums ' + faint}>{v.lines.length}</span>
      {mine && (
        <Button size="xs" variant="primary" className={GREEN} data-release-open onClick={onRelease}
          aria-label={cut!.go ? `Releasing ${cut!.version}` : `Release ${cut!.version}`}>{cut!.go ? <><ThinkingMark />Releasing…</> : 'Release'}</Button>
      )}
    </h4>
  );
}

/** Upcoming's lines: by planned version when the PM has a plan, then the ones no version holds; else as they are. */
function Planned({ lines, releases, open, onOpen, onRelease }: { lines: DoneLine[]; releases?: Releases; open: string | null; onOpen: (key: string) => void; onRelease?: () => void }) {
  if (!releases?.versions.length) return <Lines lines={lines} open={open} onOpen={onOpen} />;
  const kinds = new Map(releases.lines.map(l => [l.text, l.kind]));
  const placed = new Map(releases.lines.map(l => [l.text, l.version]));
  const loose = lines.filter(l => !placed.get(l.text));
  return (
    <div className="space-y-sm">
      {releases.versions.map(v => (
        <div key={v.version} className="space-y-3xs">
          <VersionHeading v={v} cut={releases.cut} onRelease={onRelease} />
          {v.notes && <p className={'type-caption ' + muted}>{v.notes}</p>}
          <Lines lines={lines.filter(l => placed.get(l.text) === v.version)} open={open} onOpen={onOpen} kinds={kinds} />
        </div>
      ))}
      {loose.length > 0 && (
        <div className="space-y-3xs">
          <h4 className={'type-label pt-2xs ' + faint}>Not in a planned version yet</h4>
          <Lines lines={loose} open={open} onOpen={onOpen} kinds={kinds} />
        </div>
      )}
    </div>
  );
}

export const OUTCOME_WORD: Record<PastCard['outcome'], string> = { merged: 'Merged', closed: 'Closed', unqueued: 'Unqueued', unknown: 'Unknown' };
/** The most rows a search shows: the newest matches. */
export const PAST_SHOWN = 50;

/** A past card's why, in words: the decision that merged it, or the recorded why; saying so when there is none. */
export function pastReason(c: PastCard): string {
  if (c.outcome === 'merged') return c.decision ? `${c.decision.id}${c.decision.title ? ': ' + c.decision.title : ''}` : 'No decision recorded';
  if (c.outcome === 'unknown') return 'Outcome unknown: no merge, close or unqueue names it';
  return c.why ?? 'No reason recorded';
}

/**
 * The past cards a search finds, newest first: every word in the query in the card's code, title, why, decision or
 * release (any case); a card whose code is the query itself comes first. An empty query finds nothing.
 */
export function searchPast(list: PastCard[], query: string): PastCard[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const text = (c: PastCard) => [c.code, c.title, c.why, c.decision?.id, c.decision?.title, c.release, OUTCOME_WORD[c.outcome]].filter(Boolean).join(' ').toLowerCase();
  const found = list.filter(c => { const t = text(c); return words.every(w => t.includes(w)); });
  const exact = words.length === 1 ? found.filter(c => c.code.toLowerCase() === words[0]) : [];
  return [...exact, ...found.filter(c => !exact.includes(c))];
}

function PastRow({ c }: { c: PastCard }) {
  const none = c.outcome === 'merged' ? !c.decision : !c.why;
  return (
    <li data-past={c.code} data-outcome={c.outcome} className="type-body-sm flex gap-xs">
      <span className={'type-caption w-12 shrink-0 pt-[2px] tabular-nums ' + faint}>{c.code}</span>
      <span className="min-w-0 flex-1">
        <span className="block">{c.title}</span>
        <span className={'type-caption block ' + muted}>
          <span className="font-medium text-[var(--color-text-default)]">{OUTCOME_WORD[c.outcome]}</span>
          {c.at && <> · {day(c.at)}</>}
          {c.outcome === 'merged' && <> · {c.release ? `in ${c.release}` : 'not released yet'}</>}
        </span>
        <span data-past-reason="" className={'type-caption block ' + (none ? faint : muted)}>{pastReason(c)}</span>
      </span>
    </li>
  );
}

/**
 * The search of past cards (T406 step 4): a box, and under it, while it has words, the cards it finds. The cards are
 * asked for at the first letter (`load`, once: api.ts keeps the answer for the page load); Escape empties the box.
 */
function PastSearch({ load, query, setQuery }: { load: () => Promise<PastCard[]>; query: string; setQuery: (q: string) => void }) {
  const [list, setList] = useState<PastCard[] | null>(null);
  // the query a load failed at: the next letter asks again, not the same one
  const [failedAt, setFailedAt] = useState<string | null>(null);
  const failed = failedAt !== null;
  const asking = query.trim() !== '' && list === null;
  useEffect(() => {
    if (!asking || failedAt === query) return;
    let live = true;
    load().then(l => { if (live) { setList(l); setFailedAt(null); } }, () => { if (live) setFailedAt(query); });
    return () => { live = false; };
  }, [asking, failed ? query : '']);
  const found = list ? searchPast(list, query) : [];
  return (
    <div data-past-search="" className="space-y-xs">
      <TextInput size="sm" aria-label="Search past cards" placeholder="Search past cards: a code or words" value={query} autoComplete="off" spellCheck={false}
        onChange={e => setQuery(e.target.value)} onKeyDown={e => { if (e.key === 'Escape' && query) { e.preventDefault(); setQuery(''); } }} />
      {query.trim() !== '' && (
        <section aria-label="Past cards found" className="space-y-xs">
          {failed ? <p className={'type-body-sm ' + muted}>The past cards didn't load. Type again to retry.</p>
            : !list ? <p className={'type-body-sm ' + muted}>Looking…</p>
            : !found.length ? <p className={'type-body-sm ' + muted}>No past card matches “{query.trim()}”.</p>
            : <>
                <p className={'type-caption tabular-nums ' + faint}>{found.length === 1 ? '1 past card' : `${found.length} past cards`}{found.length > PAST_SHOWN ? `, the newest ${PAST_SHOWN} shown` : ''}</p>
                <ul className="space-y-xs">{found.slice(0, PAST_SHOWN).map(c => <PastRow key={c.code} c={c} />)}</ul>
              </>}
        </section>
      )}
    </div>
  );
}

/** A done line's card chat (T453): the chats' briefs, the board's act, and whether it's the phone. */
export type CompletedChat = { chats?: Record<string, ChatBrief>; act: CardAct; narrow?: boolean };

export function Completed({ data, releases, onRelease, onDeploy, loadPast, chat }: { data: Data; releases?: Releases; onRelease?: () => void; onDeploy?: (version: string, command: string) => Promise<boolean>; loadPast?: () => Promise<PastCard[]>; chat?: CompletedChat }) {
  const [query, setQuery] = useState('');
  if (!loadPast) return <CompletedPage {...{ data, releases, onRelease, onDeploy, chat }} />;
  // while the search has words, its results are the page (the rest kept, hidden, as it was); empty, the page is as it was
  return (
    <div className="space-y-md">
      <PastSearch load={loadPast} query={query} setQuery={setQuery} />
      <div hidden={query.trim() !== ''}><CompletedPage {...{ data, releases, onRelease, onDeploy, chat }} /></div>
    </div>
  );
}

function CompletedPage({ data, releases, onRelease, onDeploy, chat }: { data: Data; releases?: Releases; onRelease?: () => void; onDeploy?: (version: string, command: string) => Promise<boolean>; chat?: CompletedChat }) {
  const reduce = useReducedMotion();
  const [view, setView] = useState<'upcoming' | 'all'>('upcoming');
  const unreleased = data.lines.filter(l => l.release === null);
  const s = data.stats;
  const last = data.releases[0];
  const [open, setOpen] = useState<string | null>(null);
  // the dialog's line stays shown while it collapses back
  const [shown, setShown] = useState<string | null>(null);
  const openLine = (key: string) => { setOpen(key); setShown(key); };
  const line = data.lines.find(l => lineKey(l) === shown && l.stats);
  return (
    <div className="space-y-md">
      <div className="grid grid-cols-2 gap-sm sm:grid-cols-4">
        <Stat value={s.unreleased} label="done, not released yet" />
        <Stat value={last ? last.tag : '–'} label={last?.date ? 'latest release, ' + day(last.date) : 'latest release'} />
        <Stat value={s.releases} label="releases so far" />
        <Stat value={s.averageGapDays === null ? '–' : s.averageGapDays.toFixed(1) + ' d'} label="between releases, on average" />
      </div>
      {data.prs && <PrStats prs={data.prs} />}
      <SegmentedControl id="completed-view" aria-label="Releases" size="sm" value={view} onChange={v => setView(v as 'upcoming' | 'all')}
        options={[{ label: `Upcoming (${unreleased.length})`, value: 'upcoming' }, { label: `Earlier releases (${data.releases.length})`, value: 'all' }]} />
      <AnimatePresence mode="wait" initial={false}>
        <motion.div key={view} initial={{ opacity: 0 }} animate={{ opacity: 1, transition: motionFor('contentIn', reduce) }} exit={{ opacity: 0, transition: motionFor('contentOut', reduce) }} className="space-y-md">
          {view === 'upcoming' ? (
            <section className="space-y-xs">
              <Heading title="Not released yet" />
              <Totals t={data.unreleasedTotals} />
              <Decisions c={data.unreleasedDecisions} list={(data.decisions ?? []).filter(d => d.release === null)} />
              {unreleased.length ? <Planned lines={unreleased} releases={releases} open={open} onOpen={openLine} onRelease={onRelease} /> : <p className={'type-body-sm ' + muted}>Everything done is released.</p>}
            </section>
          ) : (
            data.releases.map(r => (
              <section key={r.tag} className="space-y-xs">
                <Heading title={r.label ?? r.tag} r={r} />
                {/* its deploy (T170): Deploy on the newest, each one's Deployed or failed */}
                <DeployActions version={r.tag} deploy={releases?.deploy ?? null} onDeploy={onDeploy} />
                <Totals t={r.totals} />
                <Decisions c={r.decisions} list={(data.decisions ?? []).filter(d => d.release === r.tag || (r.includes ?? []).includes(d.release ?? ''))} />
                <Lines lines={data.lines.filter(l => l.release === r.tag || (r.includes ?? []).includes(l.release ?? ''))} open={open} onOpen={openLine} />
              </section>
            ))
          )}
        </motion.div>
      </AnimatePresence>
      <p className={'type-caption ' + faint}>{s.placed} of {s.total} done lines placed in a release; the rest wait for the next.</p>
      {line?.stats && (
        <StatusCardDialog id={lineKey(line)} open={open === shown} onClose={() => setOpen(null)} number={[line.id, line.stats.id].filter(Boolean).join(' · ')}
          kind={{ label: <StatusLabel status="done" /> }} title={line.text}>
          {/* its card's chat (T453), when the board gives one: the record of the card from idea to done */}
          {chat && line.stats.id
            ? <CardChat key={'chat-' + line.stats.id} ids={[line.stats.id]} chats={chat.chats} act={chat.act} narrow={chat.narrow}><StatsBody s={line.stats} /></CardChat>
            : <DialogBody><StatsBody s={line.stats} /></DialogBody>}
        </StatusCardDialog>
      )}
    </div>
  );
}
