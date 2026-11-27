// A repeat alert's Silence (T187), in the dialogs of what repeats: warnings only (a blocked member, an alarm); a
// decide, look or run never repeats, so never has one (T222).
import { Button } from '@levain/ui-react';
import { useState } from 'react';
import { SILENCES } from '../../../core/board/silence.mjs';
import type { Board as BoardApi } from '../api';

/** Until when, in one form on card and dialog: 24-hour "16:15", or "tomorrow 08:00" when it's not today. */
export const silencedWord = (until: string, now = Date.now()) => {
  const d = new Date(until), hm = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false });
  return d.toDateString() === new Date(now).toDateString() ? hm : `tomorrow ${hm}`;
};

/**
 * 1 hour, 4 hours, until tomorrow (08:00): it stops the hourly alerts only; the card stays. Silenced, it says until
 * when (small and muted) with Unsilence. Ghost buttons: a ring shows on the focused one only.
 */
export function SilenceActions({ k, until, silence }: { k: string; until?: string; silence: BoardApi['silence'] }) {
  const [busy, setBusy] = useState(false), [refused, setRefused] = useState('');
  const go = (choice: Parameters<BoardApi['silence']>[1]) => { setBusy(true); setRefused(''); void silence(k, choice).then(why => { setBusy(false); setRefused(why); }); };
  return (
    <div className="flex flex-wrap items-center gap-x-sm gap-y-3xs" data-dialog-actions data-silence={k}>
      {until ? <>
        <span className="type-caption text-[var(--color-text-muted)]" data-silenced-until>Alerts silenced until {silencedWord(until)}</span>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => go('off')}>Unsilence</Button>
      </> : <div className="flex flex-wrap gap-3xs">
        {(Object.entries(SILENCES) as [keyof typeof SILENCES, string][]).map(([c, label]) => (
          <Button key={c} size="sm" variant="ghost" disabled={busy} onClick={() => go(c)}>{label}</Button>
        ))}
      </div>}
      {refused && <span className="type-caption text-[var(--color-text-muted)]" data-silence-refused>Can't silence: {refused}</span>}
    </div>
  );
}
