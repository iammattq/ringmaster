// A done line's dialog (D217, T40, T453): a card's time, tokens and cost in full, and its card's chat, the record of the
// card from idea to done. The idea's track (T539), the chat and the Flow map's released cards open it. The Releases page that
// held it (and its past-card search, T406 step 4) went with the switch to the board's shape (T541); its numbers are
// Metrics' Shipping (Metrics.tsx).
import type { ReactNode } from 'react';
import { StatusCardDialog, type StatusMarker } from '@levain/ui-react';
import type { DoneLine, TaskStats } from '../../core/types';
import { DialogBody } from './dialog';
import { CardChat, type CardAct, type ChatBrief } from './ly1/CardChat';
import { faint, muted } from './items';
import { StatusLabel } from './ly1/status';
import { duration, modelName, money, tokenSum, tokensLong } from './statsText';
import { day } from './time';
import { closes } from './windows';

/** A done line's key: its dialog's id, and the morph its card shares with it. */
/** Two lines with no number can have the same words, in two versions (T1064). */
export const lineKey = (l: DoneLine) => 'done-' + (l.id ?? [l.text, l.release].filter(Boolean).join(' '));
const clock = (iso: string) => new Date(iso).toLocaleTimeString('en-CA', { hour: '2-digit', minute: '2-digit', hour12: false });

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

/** A done line's card chat (T453): the chats' briefs, the board's act, and whether it's the phone. */
type CompletedChat = { chats?: Record<string, ChatBrief>; act: CardAct; narrow?: boolean };

/**
 * A done line's dialog: its stats in full and its card's chat (T453), when the board gives one: the record of the card
 * from idea to done. Exported (T540) so the map and the idea's track open the same one (T539: a done
 * card under a stage); a line with no stats kept opens too, and says so above its chat.
 */
export function DoneLineDialog({ line, open, onClose, chat, markers, plain, more }: { line: DoneLine; open: boolean; onClose: () => void; chat?: CompletedChat; markers?: StatusMarker[]; /** not grown from a line or an item (T539: the chat's Open) */ plain?: boolean; /** what else the board has about it (T1064): its release, its History */ more?: ReactNode }) {
  const id = line.stats?.id ?? line.id;
  const stats = line.stats ? <StatsBody s={line.stats} /> : <p data-no-stats="" className={'type-body-sm ' + muted}>No time or cost was kept.</p>;
  const body = more ? <>{stats}{more}</> : stats;
  return (
    <StatusCardDialog id={lineKey(line) + (plain ? '-plain' : '')} open={open} onClose={closes('done', onClose)} number={[line.id, line.stats?.id].filter(Boolean).join(' · ')}
      kind={{ label: <StatusLabel status="done" /> }} title={line.text} markers={markers}>
      {chat && id
        ? <CardChat key={'chat-' + id} ids={[id]} chats={chat.chats} act={chat.act} narrow={chat.narrow}>{body}</CardChat>
        : <DialogBody>{body}</DialogBody>}
    </StatusCardDialog>
  );
}
