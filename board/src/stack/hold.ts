// A press on a For you card, held before it goes (T804, the PM's answer): the answer waits in the page for `ms` with
// an Undo, and only then is sent, so Undo never reaches the server (which rings the PM the moment an answer lands). It
// goes at once when the page is hidden or unloads (with keepalive, so the request outlives the page), when the stack
// closes, and when another card's option is pressed. One press is held at a time; each is sent once at most. Just before
// it goes, its `check` asks the board whether its item still waits; the press shows as held (Undo works) until that's in.
import { useEffect, useState, useSyncExternalStore } from 'react';

/** What the card shows while its press waits: the card's key and the answer's words. */
export type Pending = { key: string; label: string; until: number };
/** Sends the press; `away` when the page is going (keepalive). True when it went. */
export type Send = (away: boolean) => Promise<boolean>;
/** Asked just before a press is sent: null when it may go, else what to do instead (say why it was dropped). */
export type Check = () => Promise<null | (() => void)>;
type Held = Pending & { send: Send; check?: Check; checking?: Promise<boolean>; settled?: boolean };

export function createHold(ms: number, now: () => number = Date.now) {
  let pending: Held | null = null;
  // presses whose check is out, the shown one's or one another press took the place of
  const checking = new Set<Held>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const listeners = new Set<() => void>();
  let shown: Pending | null = null;
  const changed = () => { shown = pending && { key: pending.key, label: pending.label, until: pending.until }; listeners.forEach(l => l()); };
  /** Ends `p`'s wait: sent, dropped or withdrawn, whichever comes first, and only once. */
  const settle = (p: Held) => {
    p.settled = true;
    checking.delete(p);
    if (pending !== p) return;
    clearTimeout(timer);
    pending = null;
    changed();
  };
  const checked = async (p: Held, check: Check): Promise<boolean> => {
    const instead = await check();
    if (p.settled) return false;
    settle(p);
    if (!instead) return p.send(false);
    instead();
    return false;
  };
  /** Sends the held press now, if there is one; what it returns tells whether it went (`null`: nothing was held).
   *  `away`: the page is going, so nothing can wait for a check; every press still out goes at once. */
  const flush = (away = false): Promise<boolean> | null => {
    const p = pending;
    if (away) for (const c of [...checking]) if (c !== p) { settle(c); void c.send(true); }
    if (!p) return null;
    if (away || !p.check) { settle(p); return p.send(away); }
    if (!p.checking) {
      clearTimeout(timer);
      checking.add(p);
      p.checking = checked(p, p.check);
    }
    return p.checking;
  };
  /** Withdraws `key`'s press, held or still being checked: nothing is sent. The press withdrawn, or null. */
  const withdraw = (key: string): Pending | null => {
    const p = pending?.key === key ? pending : [...checking].find(c => c.key === key);
    if (p) settle(p);
    return p ?? null;
  };
  return {
    /** Holds a press; one already held goes first, but one on the same card, still being checked, gives way to this one. `sent` is told how the held one went, whenever it goes. */
    hold(key: string, label: string, send: Send, sent?: (ok: boolean) => void, check?: Check) {
      withdraw(key);
      void flush();
      const go: Send = away => send(away).then(ok => { sent?.(ok); return ok; }, () => { sent?.(false); return false; });
      clearTimeout(timer);
      pending = { key, label, until: now() + ms, send: go, check };
      timer = setTimeout(() => void flush(), ms);
      changed();
    },
    /** Withdraws the held press: nothing is sent. */
    undo() { if (pending) settle(pending); },
    withdraw,
    /** Sends `key`'s press now if it is still held: one that needs a touch of the designer's key asks for it at the press (T803). */
    sendNow(key: string) { if (pending?.key === key) void flush(); },
    flush,
    pending: () => shown,
    subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; },
  };
}
export type Hold = ReturnType<typeof createHold>;

/** The board's hold: one per page, sent at once when the page is hidden or unloads, and when it unmounts. */
export function useHold(ms: number) {
  const [h] = useState(() => createHold(ms));
  const pending = useSyncExternalStore(h.subscribe, h.pending, h.pending);
  useEffect(() => {
    const away = () => { if (document.visibilityState === 'hidden') void h.flush(true); };
    const gone = () => void h.flush(true);
    document.addEventListener('visibilitychange', away);
    window.addEventListener('pagehide', gone);
    return () => {
      document.removeEventListener('visibilitychange', away);
      window.removeEventListener('pagehide', gone);
      void h.flush();
    };
  }, [h]);
  return { ...h, pending };
}

/** The seconds left on a held press, ticking each second while it waits. */
export function useSecondsLeft(p: Pending | null) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!p) return;
    const t = setInterval(() => tick(n => n + 1), 250);
    return () => clearInterval(t);
  }, [p]);
  return p ? Math.max(1, Math.ceil((p.until - Date.now()) / 1000)) : 0;
}
