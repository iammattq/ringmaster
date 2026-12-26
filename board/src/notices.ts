// The board's notices (T75): what used to be the bar under the header, now cards in the bell's popover (NotifyBell.tsx);
// past 3 the rest wait behind "+N more" (T77, folded into T75).
// Pure, so the server-side tests reach them (test/board-notices.test.ts).
//
// Each notice has a key (what it is) and a sig (which occurrence of it). A dismissed card stays dismissed, in this
// browser, while its notice stays the same; a changed notice (a new sig: a new doorbell version, a different sync
// failure) or one that clears and comes back shows again. The cards list newest first, by when each was first seen.
// "N builds running" is no notice: the count is a quiet line in the In progress column (T77) and the header's tooltip.

/** How many cards the bell lists before "+N more". */
export const NOTICES_SHOWN = 3;

export type NoticeKey = 'updated' | 'preview' | 'stale' | 'sync' | 'offline' | 'error' | 'doorbell' | 'unsigned';
export interface Notice { key: NoticeKey; sig: string; text: string }

export interface NoticeInput {
  /** the preview build (changes aren't saved) */
  demo?: boolean
  /** a newer harness is out and waits for a quiet moment (useReloadOnUpdate) */
  updated?: boolean
  /** when the PM last updated the board, and whether that's too long ago (with how long, for the text) */
  stale?: { at: string | null | undefined; ago: string } | false
  sync?: { ok?: boolean; error?: string } | null
  connected: boolean
  error?: string | null
  doorbell?: { version: string | null; current: string | null; behind: boolean } | null
  /** open approvals no key signed, once they are refused without one (T803) */
  unsigned?: number
}

export function noticesFor(i: NoticeInput): Notice[] {
  const out: Notice[] = [];
  // the order among notices first seen together: what needs doing first, the preview's own note last
  if (i.updated) out.push({ key: 'updated', sig: 'updated', text: 'The board has been updated.' });
  if (!i.connected) out.push({ key: 'offline', sig: 'offline', text: 'Reconnecting to the board server…' });
  if (i.error) out.push({ key: 'error', sig: i.error, text: i.error });
  if (i.unsigned) out.push({ key: 'unsigned', sig: String(i.unsigned), text: `${i.unsigned} ${i.unsigned === 1 ? 'approval waits' : 'approvals wait'} for a touch of your key.` });
  if (i.sync && i.sync.ok === false) out.push({ key: 'sync', sig: i.sync.error ?? 'failed', text: 'The harness sync failed.' });
  if (i.doorbell?.behind) out.push({ key: 'doorbell', sig: `${i.doorbell.version ?? ''}>${i.doorbell.current ?? ''}`, text: 'The PM is on an older doorbell; restart the PM when convenient.' });
  if (i.stale) out.push({ key: 'stale', sig: i.stale.at ?? 'never', text: `The PM hasn't updated the board for ${i.stale.ago}.` });
  if (i.demo) out.push({ key: 'preview', sig: 'preview', text: "Preview: changes aren't saved (a snapshot of the board; reload to start over)." });
  return out;
}

/** What this browser remembers of each notice showing now: its sig, when it was first seen, and whether it was dismissed. */
export type Seen = Partial<Record<NoticeKey, { sig: string; at: number; dismissed?: boolean }>>;

/** The store after the notices changed: a new or changed notice is seen now (undismissed); a cleared one is forgotten.
 *  The same object when nothing changed, so a render can call it freely. */
export function reconcile(seen: Seen, notices: Notice[], now: number): Seen {
  const next: Seen = {};
  for (const n of notices) {
    const prev = seen[n.key];
    next[n.key] = prev && prev.sig === n.sig ? prev : { sig: n.sig, at: now };
  }
  const same = Object.keys(next).length === Object.keys(seen).length && notices.every(n => next[n.key] === seen[n.key]);
  return same ? seen : next;
}

/** The cards to show: the notices not dismissed, newest first (the list's own order among those seen together). */
export function shown<N extends Notice>(seen: Seen, notices: N[]): N[] {
  return notices
    .map((n, i) => ({ n, i, s: seen[n.key] }))
    .filter(x => !(x.s && x.s.sig === x.n.sig && x.s.dismissed))
    .sort((a, b) => (b.s?.at ?? Infinity) - (a.s?.at ?? Infinity) || a.i - b.i)
    .map(x => x.n);
}

export function dismiss(seen: Seen, key: NoticeKey): Seen {
  const s = seen[key];
  return s ? { ...seen, [key]: { ...s, dismissed: true } } : seen;
}

export const noticesKey = (project: string) => `ringmaster.notices.${project}`;

/** The stored record, or an empty one for anything unreadable. */
export function parseSeen(raw: string | null): Seen {
  try {
    const v = JSON.parse(raw ?? '{}');
    return v && typeof v === 'object' && !Array.isArray(v) ? v as Seen : {};
  } catch { return {}; }
}

/** The bell's list (T77): the first NOTICES_SHOWN cards, and how many wait behind "+N more" until it's opened. */
export function stackOf<N>(cards: N[], opened: boolean): { list: N[]; more: number } {
  return opened || cards.length <= NOTICES_SHOWN ? { list: cards, more: 0 } : { list: cards.slice(0, NOTICES_SHOWN), more: cards.length - NOTICES_SHOWN };
}
