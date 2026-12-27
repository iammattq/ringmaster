// For you's unread items (T798): the bar shakes and pulses while any item in it is unread. An item is read once it
// has been opened (its dialog) or shown as the front card of the open stack; the read keys (the stack's getKey, or for an
// answer its own readKey: its thread's next one is unread, T1048) live in this browser's localStorage, one list per
// `scope` (the project), so a reload doesn't start the nudge again for items already read. An answer the board says was
// opened, in Ideas or on another screen, is read too (T1048, CardStack's isRead).
// An item answered or gone stops counting; its key leaves the list, so one that comes back is new.
import { useEffect, useState } from 'react';

export const unreadKey = (scope: string) => 'rm-foryou-read:' + scope;

/** The stored read keys, or none: a missing, broken or unreadable entry reads as nothing read. */
export function parseRead(raw: string | null | undefined): string[] {
  try {
    const v: unknown = JSON.parse(raw ?? '[]');
    return Array.isArray(v) ? v.filter((k): k is string => typeof k === 'string') : [];
  } catch { return []; }
}

/** The keys of `keys` not yet read, in their order. */
export const unreadOf = (keys: string[], read: Iterable<string>) => {
  const r = new Set(read);
  return keys.filter(k => !r.has(k));
};

/** The read list kept for `keys` (the items in the stack now): `read` plus `add`, less the keys no longer in the stack.
 *  With the stack empty nothing is dropped (a stack not yet filled mustn't forget what was read). Unchanged, the same
 *  array comes back. */
export function nextRead(read: string[], keys: string[], add: string[] = []): string[] {
  const here = new Set(keys);
  const kept = keys.length ? read.filter(k => here.has(k)) : read;
  const more = add.filter(k => here.has(k) && !kept.includes(k));
  return kept.length === read.length && !more.length ? read : [...kept, ...more];
}

const load = (scope: string) => { try { return parseRead(localStorage.getItem(unreadKey(scope))); } catch { return []; } };
const save = (scope: string, read: string[]) => { try { localStorage.setItem(unreadKey(scope), JSON.stringify(read)); } catch { /* private window, blocked storage */ } };

/** The stack's unread keys, given its keys now and the keys being read now (the open card, the front card of the open
 *  stack). Without a `scope` nothing is kept across reloads. */
export function useUnread(scope: string | undefined, keys: string[], reading: string[]) {
  const [read, setRead] = useState(() => (scope ? load(scope) : []));
  const k = keys.join('\n'), r = reading.join('\n');
  useEffect(() => {
    setRead(was => {
      const next = nextRead(was, keys, reading);
      if (next !== was && scope) save(scope, next);
      return next;
    });
  }, [k, r, scope]); // eslint-disable-line react-hooks/exhaustive-deps
  return unreadOf(keys, nextRead(read, keys, reading));
}

/** The stack's order (T805): the unread keys first, then the read ones, each in the stack's own order. */
export const unreadFirst = (keys: string[], unread: string[]) => {
  const u = new Set(unread);
  return [...keys.filter(k => u.has(k)), ...keys.filter(k => !u.has(k))];
};

/** The order `held` as the stack opened, kept while it's open so nothing moves under the designer's finger: the keys
 *  still in the stack in that order, then any that came since, in the stack's order. */
export const heldOrder = (held: string[], keys: string[]) => {
  const here = new Set(keys), was = new Set(held);
  return [...held.filter(k => here.has(k)), ...keys.filter(k => !was.has(k))];
};

/** The card to show when `key`, shown, has left the stack (T804: answered from its card): the first after it in the
 *  order it was in (`was`) that's still in `keys`, wrapping round; none when it was never there or nothing is left. */
export const afterGone = (was: string[], key: string, keys: string[]) => {
  const i = was.indexOf(key), here = new Set(keys);
  if (i < 0) return undefined;
  return [...was.slice(i + 1), ...was.slice(0, i)].find(k => here.has(k));
};
