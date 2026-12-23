// Work the board would otherwise do again on every rebuild (T880): the same few thousand lines searched for card codes.
const MAX = 20_000;

/** `fn` of one string, each answer kept; past MAX of them it starts over. A list comes back as a copy, so a caller can
 *  add to its own. */
export function memo(fn) {
  const had = new Map();
  return (text) => {
    const key = String(text ?? "");
    let v = had.get(key);
    if (v === undefined) {
      v = fn(key);
      if (had.size >= MAX) had.clear();
      had.set(key, v);
    }
    return Array.isArray(v) ? v.slice() : v;
  };
}

/** `fn`'s answer for `key`, asked again once `mark` differs from last time, and after `most` ms whatever the mark says. A
 *  null mark asks every time, and an undefined answer (git couldn't run, say) is never kept. */
export function marked(most = 60_000) {
  const had = new Map();
  return (key, mark, fn) => {
    const h = had.get(key), now = Date.now();
    if (mark !== null && h?.mark === mark && now - h.at < most) return h.v;
    const v = fn();
    if (mark !== null && v !== undefined) had.set(key, { mark, v, at: now });
    return v;
  };
}
