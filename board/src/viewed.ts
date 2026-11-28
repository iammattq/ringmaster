// When a Your work card counts as viewed (T252, D-T252: "It's open when I've viewed it (not buried in the stack)"): it
// was face up on screen for about a second (CardStack's onShown: in the desktop row, the row's right pile only by its
// top card; on top of the phone's pile; every card while the stack is spread out), or opened in its dialog. A card
// buried under others, or on a page in the background, never counts. Each is told once per watch.
import { useEffect, useMemo, useRef, useState } from 'react';

/** How long a card is face up before it counts as viewed, in ms. */
export const VIEW_MS = 1000;

/** A watch over the cards face up now: `show` is told the whole set each time it changes; a card in it for `ms` straight
 *  is reported once. Leaving the set before then starts it over. */
export function viewWatch(report: (key: string) => void, ms = VIEW_MS) {
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const done = new Set<string>();
  return {
    show(keys: Iterable<string>) {
      const now = new Set(keys);
      for (const [k, t] of timers) if (!now.has(k)) { clearTimeout(t); timers.delete(k); }
      for (const k of now) {
        if (done.has(k) || timers.has(k)) continue;
        timers.set(k, setTimeout(() => { timers.delete(k); done.add(k); report(k); }, ms));
      }
    },
    stop() { for (const t of timers.values()) clearTimeout(t); timers.clear(); },
  };
}

/** Reports each of `keys` (the cards face up, and the one open) once it has been shown a second while the page is in
 *  view. `scope` (the project shown) starts a fresh watch, so another project's same id counts on its own. */
export function useViewed(keys: string[], report: (key: string) => void, scope: string) {
  const tell = useRef(report);
  tell.current = report;
  const watch = useMemo(() => viewWatch(k => tell.current(k)), [scope]);
  useEffect(() => () => watch.stop(), [watch]);
  const [visible, setVisible] = useState(() => document.visibilityState !== 'hidden');
  useEffect(() => {
    const f = () => setVisible(document.visibilityState !== 'hidden');
    document.addEventListener('visibilitychange', f);
    return () => document.removeEventListener('visibilitychange', f);
  }, []);
  const key = keys.join('\n');
  useEffect(() => { watch.show(visible ? keys : []); }, [watch, key, visible]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** The queue ids a Your work slot stands for, as the server keeps them (core/board/actions.mjs markViewed): a pair's
 *  look and its decide (the slot's id is the look's), any other slot its own id. */
export const slotIds = (s: { kind: string; id: string; decide?: { id: string } }) => (s.kind === 'pair' && s.decide ? [s.id, s.decide.id] : [s.id]);
