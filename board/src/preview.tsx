// T174: a way back to the board from a preview link in the Home Screen app.
// iOS opens a link inside the app's scope (the manifest's `/`: the board's own origin) in the app's own window, with no
// browser chrome and no back: `target="_blank"` makes no difference there (WWDC23: "Links within the scope open within
// the web app"). Previews are on that origin (the Tailscale host's /preview/, core/previews.mjs), so opening one left
// the board for good, short of killing the app. A link to any other origin opens in iOS's Safari sheet with its Done,
// so it is left alone.
// - In standalone, a click on any same-origin link (a look's or decide's links, a link in markdown, an environment)
//   opens the page in a sheet over the board instead: levain's BottomSheet with a head of "← Board" (closes it) and
//   "Open in Safari", the page in an iframe filling the rest. The board stays where it was underneath (its scroll, the
//   open dialog), and focus goes back to the link on close (useDialogFocus).
// - One listener on the document (capture phase), so every link the board draws is covered without each one knowing.
// - A page that won't be framed (X-Frame-Options, CSP frame-ancestors) is caught on load: the frame then shows no page
//   of this origin. The sheet says so and keeps "Open in Safari"; it doesn't fall back to a new tab, which for a
//   same-origin link is the trap itself. Neither server on that origin refuses framing today.
// - "Open in Safari": on iOS the undocumented `x-safari-https://` scheme (the only way out of a Home Screen app to
//   Safari; known from Safari's URL schemes). Elsewhere (an installed desktop app) a plain new tab.
// - Outside standalone (a Safari tab, a desktop browser) links behave as before.
import { BottomSheet, Button } from '@levain/ui-react';
import { ArrowLeft, ExternalLink } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { STANDALONE } from './ImageViewer';
import { isIOS } from './notifyRow';
import { muted } from './items';
import { closes } from './windows';

/** The manifest's scope (board/public/manifest.webmanifest). */
export const SCOPE = '/';

/** Whether iOS keeps this link inside the Home Screen app: http(s), the board's own origin, inside the scope. */
export function staysInApp(href: string, page: string, scope = SCOPE): boolean {
  let u: URL, p: URL;
  try { u = new URL(href, page); p = new URL(page); } catch { return false; }
  return /^https?:$/.test(u.protocol) && u.origin === p.origin && u.pathname.startsWith(scope);
}

/** The Home Screen app: the media query, or iOS's navigator.standalone. */
export const isStandalone = (matches: (query: string) => boolean, iosStandalone = false) => iosStandalone || matches(STANDALONE);

/** Where "Open in Safari" goes: on iOS, Safari's own scheme for an https page; elsewhere the page itself. */
export const safariHref = (url: string, ios: boolean) => (ios && url.startsWith('https://') ? 'x-safari-' + url : url);

/** Whether a frame that has loaded `url` shows the page: a refused one shows an error page of another origin (reading its
 *  address throws) or stays blank. A published page has no origin either (T1041, core/previews.mjs) and its address can't
 *  be read, so there the load is the answer: that server never refuses a frame. A project's own study starts at the
 *  board's /api/study, which leads to one. */
export function showsPage(win: { location: { href: string } } | null | undefined, url: string): boolean {
  if (/^\/(preview\/|api\/study$)/.test(new URL(url, 'https://board').pathname)) return !!win;
  try { return !!win && win.location.href !== 'about:blank'; } catch { return false; }
}

/** A frame's state after a load: only the first load decides shown or refused. A preview that later navigates inside
 *  its frame (to another origin, whose address can't be read) stays shown. */
export type FrameState = 'loading' | 'shown' | 'refused';
export const afterLoad = (state: FrameState, shows: boolean): FrameState => (state !== 'loading' ? state : shows ? 'shown' : 'refused');

/** The link a click opens in the sheet, or null: a plain left click on a same-origin link in standalone. */
export function sheetLink(e: Pick<MouseEvent, 'button' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'target'>, page: string, standalone: boolean): HTMLAnchorElement | null {
  if (!standalone || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return null;
  const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
  if (!a || a.hasAttribute('download') || a.hasAttribute('data-no-sheet')) return null;
  return staysInApp(a.getAttribute('href')!, page) ? a : null;
}

const standaloneNow = () => isStandalone(q => window.matchMedia(q).matches, (navigator as { standalone?: boolean }).standalone === true);
const iosNow = () => isIOS(navigator.userAgent, navigator.maxTouchPoints ?? 0);

/** What the head names: the link's own words, else the page's path. */
const nameOf = (a: HTMLAnchorElement) => a.textContent?.trim() || new URL(a.href).pathname;

/** The sheet, and the document's listener that opens it. Mounted once, beside the board. */
export function PreviewSheet() {
  const [open, setOpen] = useState<{ url: string; name: string } | null>(null);
  const [shown, setShown] = useState(open);
  useEffect(() => {
    const click = (e: MouseEvent) => {
      const a = sheetLink(e, location.href, standaloneNow());
      if (!a) return;
      e.preventDefault();
      setOpen({ url: a.href, name: nameOf(a) });
    };
    // the capture phase: dialogs stop clicks from bubbling past their panel (levain's sheet and overlay)
    document.addEventListener('click', click, true);
    return () => document.removeEventListener('click', click, true);
  }, []);
  // the page stays in the sheet while it drops away
  if (open && open !== shown) setShown(open);
  const close = () => setOpen(null);
  // focus starts on ← Board, the way back (this effect runs after the sheet's own, which focuses its panel)
  const board = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (open) board.current?.focus({ preventScroll: true }); }, [open]);
  const ios = iosNow();
  return (
    <BottomSheet open={!!open} onClose={closes('preview', close)} label={shown ? `Preview: ${shown.name}` : 'Preview'}
      head={shown && (
        <div className="flex items-center gap-xs" data-preview-head>
          <Button ref={board} size="sm" variant="ghost" Icon={ArrowLeft} onClick={close} className="-ml-xs shrink-0">Board</Button>
          <span className={'type-caption min-w-0 flex-1 truncate text-center ' + muted}>{shown.name}</span>
          <Button size="sm" variant="outline" Icon={ExternalLink} href={safariHref(shown.url, ios)} external data-no-sheet className="shrink-0">
            {ios ? 'Open in Safari' : 'Open in a tab'}
          </Button>
        </div>
      )}>
      {shown && <Page key={shown.url} url={shown.url} name={shown.name} ios={ios} />}
    </BottomSheet>
  );
}

/** The sheet's cap (levain's SHEET_MAX_HEIGHT), less what the sheet draws around its body: the page's frame fills it.
 *  levain's BottomSheet sizes to its content with no body that fills it (a gap), so the frame is sized to the cap. */
export const fillHeight = (around: number) => `calc(100dvh - var(--safe-top, 0px) - 2rem - ${Math.round(around)}px)`;

/** The page in its frame, filling the sheet: the sheet's handle and head and its body's padding measured, as they
 *  change with the safe area and the head's wrapping. */
function Page({ url, name, ios }: { url: string; name: string; ios: boolean }) {
  const box = useRef<HTMLDivElement>(null), frame = useRef<HTMLIFrameElement>(null);
  const [state, setState] = useState<FrameState>('loading');
  const [around, setAround] = useState(0);
  useLayoutEffect(() => {
    const body = box.current?.closest<HTMLElement>('[data-sheet-body]'), grab = body?.parentElement?.querySelector<HTMLElement>('[data-sheet-grab]');
    if (!body || !grab) return;
    const measure = () => { const cs = getComputedStyle(body); setAround(grab.offsetHeight + parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom)); };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(grab);
    addEventListener('resize', measure);
    return () => { ro.disconnect(); removeEventListener('resize', measure); };
  }, []);
  return (
    <div ref={box} className="relative flex shrink-0 flex-col" style={{ height: fillHeight(around) }} data-preview data-state={state}>
      {state !== 'shown' && (
        <p className={'type-body-sm absolute inset-x-0 top-0 p-md text-center ' + muted} role={state === 'refused' ? 'status' : undefined}>
          {state === 'refused' ? `This page won’t show inside the board. Open it ${ios ? 'in Safari' : 'in a tab'}, or go back to the board.` : `Loading ${name}…`}
        </p>
      )}
      {/* a published page has no origin, and a frame without the board's may use a copy button only when told so (T1041) */}
      <iframe ref={frame} src={url} title={name} data-preview-frame allow="clipboard-write *"
        onLoad={() => { const shows = showsPage(frame.current?.contentWindow, url); setState(s => afterLoad(s, shows)); }}
        className={'min-h-0 w-full flex-1 rounded-[var(--radius-md)] border border-[var(--color-border-subtle)] bg-transparent ' + (state === 'refused' ? 'invisible' : '')} />
    </div>
  );
}
