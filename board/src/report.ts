// T62: the page's errors reach the board's journal. A render error caught by a boundary (boundary.tsx), an uncaught
// error and an unhandled rejection are posted to /api/client-error (core/board/server.mjs), which writes them with the
// page's version and the browser's user agent. A blank page on the phone is then a line in
// `journalctl --user -u ringmaster-board`, not a guess. The preview builds have no server: nothing is sent.
import { DEMO } from './api';

/** What the page posts; the server adds the user agent from the request. */
export type ClientError = { kind: 'render' | 'error' | 'rejection'; message: string; where?: string; stack?: string; version?: string; page?: string; client: string };

/** The most a page sends, and never the same error twice: a render loop can't flood the journal (the server limits too). */
export const PAGE_MOST = 10;
const sent = new Set<string>();
let version = '';
/** This page load's id: the server limits reports per page (core/board/client-error.mjs). */
const CLIENT = Math.random().toString(36).slice(2, 12) + Date.now().toString(36);

/** The version the page was loaded under, for each report (main.tsx sets it once the first state arrives). */
export function setReportVersion(v: string | null | undefined) { version = v ?? ''; }

/** An error's first line: what the boundary shows and the journal leads with. */
export function firstLine(e: unknown): string {
  const s = e instanceof Error ? `${e.name}: ${e.message}` : typeof e === 'string' ? e : (() => { try { return JSON.stringify(e); } catch { return String(e); } })();
  return (s ?? '').split('\n')[0]!.slice(0, 300) || 'Unknown error';
}

/** The report for an error, or null when this page has already sent it or sent its most. Pure but for the page's tally. */
export function reportFor(kind: ClientError['kind'], e: unknown, where?: string, extra = ''): ClientError | null {
  const message = firstLine(e), key = `${kind}|${where ?? ''}|${message}`;
  if (sent.has(key) || sent.size >= PAGE_MOST) return null;
  sent.add(key);
  const stack = ((e instanceof Error && e.stack) || '') + (extra ? '\n' + extra : '');
  return { kind, message, ...(where ? { where } : {}), ...(stack ? { stack: stack.split('\n').slice(0, 12).join('\n').slice(0, 3000) } : {}), version, client: CLIENT, page: typeof location === 'undefined' ? '' : location.pathname + location.search };
}

/** Posts an error to the board server; never throws, never waits. */
export function reportError(kind: ClientError['kind'], e: unknown, where?: string, extra?: string) {
  if (DEMO) return;
  const r = reportFor(kind, e, where, extra);
  if (!r) return;
  try {
    void fetch('/api/client-error', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(r), keepalive: true }).catch(() => {});
  } catch {}
}

/** The page-wide catchers: an uncaught error and an unhandled rejection. Once, at start. */
export function installErrorReporting() {
  window.addEventListener('error', ev => reportError('error', ev.error ?? ev.message, ev.filename ? `${ev.filename}:${ev.lineno}:${ev.colno}` : undefined));
  window.addEventListener('unhandledrejection', ev => reportError('rejection', ev.reason));
}

/** Tests only: forget what this page has sent. */
export function resetReports() { sent.clear(); }
