// The preview's snapshot read as if taken just now (TH1): every ISO time in it moved forward by the time since it was
// recorded (`recordedAt`, the sample fixture's; else `at`, a live board's snapshot), as e2e/fixture-server.mjs does for
// the e2e runs. Without it the preview's ages grow by a day every day it stays up.
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

export function shiftToNow<T>(snapshot: T, now = Date.now()): T {
  const s = snapshot as { recordedAt?: string; at?: string };
  const from = Date.parse(s.recordedAt ?? s.at ?? '');
  if (!Number.isFinite(from)) return snapshot;
  const shift = now - from;
  const moved = (v: unknown): unknown =>
    typeof v === 'string' && ISO.test(v) ? new Date(Date.parse(v) + shift).toISOString()
      : Array.isArray(v) ? v.map(moved)
        : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, moved(x)])) : v;
  return moved(snapshot) as T;
}
