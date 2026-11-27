// T62: a render error never leaves a blank page. Without a boundary React unmounts the whole tree when one component
// throws, and the phone shows an empty page in the board's colour. A Guard catches it where it is: the page (main.tsx,
// with a bar of its own, since the board's bar is inside what failed), each column or phone page, the stack, Releases
// and the dialogs (ly1/Board.tsx). It shows a plain line with Reload, the error's first line under it, and reports the
// error to the board's journal (report.ts). A fresh state (`reset` changes) tries the part again.
import { Component, useEffect, type ErrorInfo, type ReactNode } from 'react';
import { firstLine, reportError } from './report';
import { clearStartup } from './startup/handoff';
import { Wordmark } from './ly1/Wordmark';

export const GUARD_TEXT = 'This part of the board hit an error.';

/** What a Guard shows in place of the part that threw. */
export function GuardMessage({ where, error, float }: { where: string; error: unknown; float?: boolean }) {
  return (
    <div role="alert" data-guard={where}
      className={'card space-y-3xs ' + (float ? 'fixed inset-x-md bottom-md z-50 shadow-lg' : '')}>
      <p className="type-body-sm m-0">
        {GUARD_TEXT}{' '}
        <button type="button" onClick={() => location.reload()} className="underline underline-offset-2">Reload</button>
      </p>
      <p className="type-caption m-0 break-words text-[var(--color-text-muted)]" data-guard-error>{firstLine(error)}</p>
    </div>
  );
}

type Props = { where: string; reset?: unknown; float?: boolean; fallback?: (error: unknown) => ReactNode; children: ReactNode };

export class Guard extends Component<Props, { error: unknown; failed: boolean; at: unknown }> {
  state = { error: null as unknown, failed: false, at: this.props.reset };
  static getDerivedStateFromError(error: unknown) { return { error, failed: true }; }
  // a new state (or whatever `reset` names) tries the part again: what threw may have been the data
  static getDerivedStateFromProps(p: Props, s: { failed: boolean; at: unknown }) {
    return p.reset !== s.at ? { error: null, failed: false, at: p.reset } : null;
  }
  componentDidCatch(error: unknown, info: ErrorInfo) { reportError('render', error, this.props.where, info.componentStack ?? ''); }
  render() {
    if (!this.state.failed) return this.props.children;
    return this.props.fallback ? this.props.fallback(this.state.error) : <GuardMessage where={this.props.where} error={this.state.error} float={this.props.float} />;
  }
}

/** The page's own bar and the message, for an error above every other Guard (the board's bar is what failed). A crash
 *  before the first state would leave it under the startup page (T185) with no Reload in sight, so it clears that. */
export function PageFallback({ error }: { error: unknown }) {
  useEffect(clearStartup, []);
  return (
    <div className="flex min-h-[100dvh] flex-col">
      <header className="flex h-11 shrink-0 items-center gap-lg border-b border-[var(--color-border-subtle)] px-md">
        <Wordmark />
      </header>
      <main className="p-md"><GuardMessage where="page" error={error} /></main>
    </div>
  );
}

/** A card that throws on purpose (`?throw=<id>`): the browser checks' way to force a render error (e2e/t62-check.mjs). */
export const THROW = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('throw') : null;
export function maybeThrow(id: string) { if (THROW && id === THROW) throw new Error(`Forced render error on ${id} (?throw)`); }
