// A chat on screen is read (T633, a card's since T1031).
import { useEffect, useRef } from 'react';

/** Runs `read` while `unread`, the page in front: at once, or when the page comes back in front (a board left open in
 *  another tab doesn't read an answer that comes meanwhile). */
export function useReadWhileShown(unread: boolean, read: () => void) {
  const latest = useRef(read);
  latest.current = read;
  useEffect(() => {
    if (!unread) return;
    const go = () => { if (document.visibilityState === 'visible') latest.current(); };
    go();
    document.addEventListener('visibilitychange', go);
    return () => document.removeEventListener('visibilitychange', go);
  }, [unread]);
}
