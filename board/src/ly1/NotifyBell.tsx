// Notifications (T59): a bell in the header beside the light/dark toggle (D-T75completed; it was beside the Your work
// heading), on every tab, and in the phone's header. It shows whether this browser gets
// them (a bell, or a struck-out bell when off or not set up; "Notifications: on" / "Notifications: off"), and opens a
// small popover (HeadPopover.tsx) with the Notifications row: a switch that subscribes this browser to the board's Web
// Push (on the laptop's own page, one that turns the desktop notifications on and off, T108), or a line saying why there
// is none here (notifications.ts, notifyRow.ts rowFor).
// T108: a rule between the notice cards and the row, and one between the row and the foot (the harness line), each only
// where both sides have something. levain has no separator: a 1px line in the board's border token (a design-system gap).
// T75: the board's notices (notices.ts: the PM not updating, the sync failing, reconnecting, an older doorbell, a new
// version with its Reload…) are simple cards above that row, newest first, each with an X that dismisses it in this
// browser until it changes or comes back; past 3 they stack behind "+N more" (T77). While one waits, the bell has a
// classic red dot badge, no number (D-T75completed).
// levain has no bell icon: lucide's, as the board's other icons (a design-system gap).
import { Switch } from '@levain/ui-react';
import { Bell, BellOff, X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { dismiss, noticesKey, NOTICES_SHOWN, parseSeen, reconcile, shown, stackOf, type Notice, type NoticeKey, type Seen } from '../notices';
import { useNotifications } from '../notifications';
import { HeadPopover } from './HeadPopover';

export type NoticeCard = Notice & { action?: ReactNode };

const load = (project: string) => { try { return parseSeen(localStorage.getItem(noticesKey(project))); } catch { return {}; } };

/** The notices to show as cards, this browser's dismissals kept in its storage per project. */
function useNoticeCards(project: string, notices: NoticeCard[]) {
  const [seen, setSeen] = useState<Seen>(() => load(project));
  const sigs = notices.map(n => n.key + '=' + n.sig).join('\n');
  useEffect(() => { setSeen(load(project)); }, [project]);
  useEffect(() => { setSeen(s => reconcile(s, notices, Date.now())); }, [sigs, project]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { try { localStorage.setItem(noticesKey(project), JSON.stringify(seen)); } catch { /* storage off: dismissals last the page */ } }, [seen, project]);
  return { cards: shown(seen, notices), close: (key: NoticeKey) => setSeen(s => dismiss(s, key)) };
}

/** The cards, newest first; past 3 the rest wait behind "+N more" (T77). Inside the popover, so it starts stacked
 *  again each time the popover opens. */
function NoticeList({ cards, close }: { cards: NoticeCard[]; close: (key: NoticeKey) => void }) {
  const [opened, setOpened] = useState(false);
  const { list, more } = stackOf(cards, opened);
  const ul = useRef<HTMLUListElement>(null);
  // "+N more" goes as it opens them: focus moves to the first card it brought out
  const openMore = () => {
    setOpened(true);
    requestAnimationFrame(() => ul.current?.querySelectorAll<HTMLButtonElement>('.notice-x')[NOTICES_SHOWN]?.focus());
  };
  // a dismissed card's focus goes to the next card's X, or with none left after it, to the Notifications switch
  const dismissAt = (key: NoticeKey, i: number) => {
    const panel = ul.current?.closest<HTMLElement>('[role="dialog"]');
    close(key);
    requestAnimationFrame(() => {
      const next = panel?.querySelectorAll<HTMLButtonElement>('.notice-x')[i];
      (next ?? panel?.querySelector<HTMLElement>('[data-notify-row] input, [data-notify-row] button'))?.focus();
    });
  };
  return (
    <ul ref={ul} data-notice-list className="m-0 flex list-none flex-col gap-2xs p-0">
      {list.map((c, i) => (
        <li key={c.key}>
          <div data-notice={c.key} className="notice-card">
            <div className="flex items-start gap-2xs py-2xs pl-xs pr-3xs">
              <p className="type-caption m-0 min-w-0 flex-1 text-[var(--color-text-default)]">{c.text}{c.action}</p>
              <button type="button" aria-label={`Dismiss: ${c.text}`} title="Dismiss" onClick={() => dismissAt(c.key, i)} className="notice-x"><X aria-hidden size={14} /></button>
            </div>
          </div>
        </li>
      ))}
      {more > 0 && (
        <li className="notice-more">
          <button type="button" data-notice-more onClick={openMore} aria-label={`${more} more notice${more > 1 ? 's' : ''}`}>+{more} more</button>
        </li>
      )}
    </ul>
  );
}

export function NotifyBell({ project, notices = [], foot }: { project: string; notices?: NoticeCard[]; foot?: ReactNode }) {
  const { row, busy, error, toggle } = useNotifications(project);
  const { cards, close } = useNoticeCards(project, notices);
  const id = useId();
  const Icon = row.on ? Bell : BellOff;
  const icon = (
    <span className="notify-icon">
      <Icon aria-hidden size={16} />
      {cards.length > 0 && <span aria-hidden className="notify-dot" data-notice-dot />}
    </span>
  );
  const label = `Notifications: ${row.on ? 'on' : 'off'}${cards.length ? ` · ${cards.length} unread notice${cards.length > 1 ? 's' : ''}` : ''}`;
  return (
    <HeadPopover icon={icon} label={label} title="Notifications" side="right" menu="notify" data-notify={row.on ? 'on' : 'off'}
      data-notices={cards.map(c => c.key).join(' ') || undefined}>
      {cards.length > 0 && <><NoticeList cards={cards} close={close} /><hr data-notify-rule className="notify-rule" /></>}
      <div data-notify-row className="flex flex-col gap-3xs">
        {row.kind === 'switch' ? (
          <div className="flex items-center justify-between gap-xs">
            <label htmlFor={id} className="type-label-sm">Notifications</label>
            <Switch id={id} size="sm" checked={row.on} disabled={busy} onChange={v => void toggle(v)} />
          </div>
        ) : (
          <>
            <span className="type-label-sm">Notifications</span>
            <p className="type-caption m-0 text-[var(--color-text-muted)]">{row.text}</p>
          </>
        )}
        {error && <p role="alert" className="type-caption m-0 text-[var(--color-text-muted)]">{error}</p>}
      </div>
      {/* the rule above the foot is its top border; an empty foot (the phone's, without ?debug) isn't there at all */}
      <div data-notify-foot className="notify-foot">{foot}</div>
    </HeadPopover>
  );
}
