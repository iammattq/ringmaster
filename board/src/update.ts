// UP1 on the page: an open board reloads itself onto a new harness version at a quiet moment, and keeps whatever the
// designer was typing. The rules are core/board/reload.mjs's (shared with its tests); this reads the page for them.
import { useEffect, useRef, useState } from 'react';
import { assetOk, draftKey, noteAfter, pageAssets, reloadAction } from '../../core/board/reload.mjs';
import { inFlight } from './api';
import { retryAfter, UPDATE_RETRY } from './connection';
import { tray } from './stack/tray';

/** Shown to the designer: not inside a hidden part of the page, as the closed add menu's panel and its forms stay mounted
 *  (T259: levain's FabMenu marks them aria-hidden and inert). A draft there is kept in the browser anyway (useDraft). */
const shown = (el: Element) => !el.closest('[aria-hidden="true"], [inert]');

/** What the page is in the middle of, read from the page itself so every part counts without wiring. */
export function busy() {
  const dialog = [...document.querySelectorAll('[role="dialog"]')].some(shown);
  // a pointer drag turns off text selection; a keyboard drag marks the carried item
  const drag = document.body.style.userSelect === 'none' || !!document.querySelector('[aria-grabbed="true"]');
  const unsent = [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('textarea, input[type="text"], input:not([type])')].some(el => shown(el) && el.value.trim() !== '')
    // approvals waiting in the tray live only in this page (T1011), another project's too: a reload the designer didn't make would drop them
    || tray.waiting();
  return { dialog, drag, unsent, inFlight: inFlight() };
}

/** Whether the page is in view (T292). */
const inView = () => typeof document === 'undefined' || document.visibilityState !== 'hidden';

/** Whether the new page is there to reload onto: the page answers and names assets, and each of them answers (T62). */
export async function newPageReady(): Promise<boolean> {
  // no reload while the browser says it's offline (T173): a reload that half-loads is a white page on the phone
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
  try {
    const page = await fetch('/', { cache: 'no-store' });
    if (!page.ok) return false;
    const assets = pageAssets(await page.text());
    if (!assets.length) return false;
    const answers = await Promise.all(assets.map(a => fetch(a, { method: 'HEAD', cache: 'no-store' }).then(r => assetOk(r.status, r.headers.get('content-type'))).catch(() => false)));
    return answers.every(Boolean);
  } catch { return false; }
}

/** The header's Reload (the "updated" note): only onto a page that's there; false, and no reload, when it isn't. */
export async function reloadIfReady(): Promise<boolean> {
  const ok = await newPageReady();
  if (ok) location.reload();
  return ok;
}

/**
 * Watches for a new harness version. Reloads at a quiet moment; returns true while a new version waits because the
 * designer is mid-action (the header then offers "updated, reload").
 */
export function useReloadOnUpdate(loaded: string | null, current: string | null | undefined): boolean {
  const [note, setNote] = useState(false);
  const lastInput = useRef(0);
  const currentRef = useRef(current);
  currentRef.current = current;
  // T292: when the page last came into view: set at mount and by visibilitychange only, never by a new version arriving
  // (that would read as "just came into view" and reload a page being read)
  const visibleSince = useRef<number | null>(null);
  if (visibleSince.current === null) visibleSince.current = inView() ? Date.now() : 0;
  useEffect(() => {
    const onVisibility = () => { if (inView()) visibleSince.current = Date.now(); };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);
  useEffect(() => {
    const touched = () => { lastInput.current = Date.now(); };
    const events = ['pointerdown', 'keydown', 'input', 'wheel'] as const;
    for (const e of events) window.addEventListener(e, touched, { passive: true, capture: true });
    // T292: in view, the page may be being read: reloadAction waits for it to come into view or be left alone
    const onVisibility = () => check();
    document.addEventListener('visibilitychange', onVisibility);
    // after a check the new page didn't pass, the next waits longer each time (1 s up to 30 s, T173)
    let checking = false, notBefore = 0, failures = 0, gone = false;
    const check = () => {
      if (checking || Date.now() < notBefore) return;
      const a = reloadAction({ loaded, current: currentRef.current ?? null, ...busy(), lastInputAt: lastInput.current, now: Date.now(), visible: inView(), visibleSince: visibleSince.current ?? 0 });
      if (a !== 'reload') { setNote(shown => noteAfter(a, shown)); return; }
      // the reload only onto a page that's there: a server mid-restart, or a build without its assets, waits
      checking = true;
      void newPageReady().then(ok => {
        checking = false;
        if (gone) return;
        // still quiet, still new, now the page is there; else the header offers the reload and this asks again later
        const still = reloadAction({ loaded, current: currentRef.current ?? null, ...busy(), lastInputAt: lastInput.current, now: Date.now(), visible: inView(), visibleSince: visibleSince.current ?? 0 });
        if (ok && still === 'reload') { location.reload(); return; }
        if (ok) failures = 0; else notBefore = Date.now() + retryAfter(++failures, UPDATE_RETRY);
        setNote(shown => !ok || noteAfter(still, shown));
      });
    };
    check();
    const timer = setInterval(check, 1000);
    return () => { gone = true; clearInterval(timer); document.removeEventListener('visibilitychange', onVisibility); for (const e of events) window.removeEventListener(e, touched, { capture: true }); };
  }, [loaded, current]);
  return note;
}

/** Adds a line to a draft kept in the browser (T541: a study's New brainstorm into New's), once: a draft that holds it
 *  already is left. Read by the next useDraft that opens it. */
export function addToDraft(project: string, id: string, text: string) {
  const key = draftKey(project, id);
  try {
    const was = localStorage.getItem(key) ?? '';
    if (!was.includes(text)) localStorage.setItem(key, was.trim() ? `${was.trimEnd()}\n\n${text}` : text);
  } catch {}
}

/** Whether an item has words or images kept for its answer (T804: a press on its For you card then opens the full card,
 *  so they go with it). */
export function hasDraft(project: string, id: string) {
  try { return [id, id + '#images'].some(k => !!localStorage.getItem(draftKey(project, k))?.trim()); } catch { return false; }
}

/** Forgets what was kept for an item's answer once the tray has sent it (T1011): its words, its images, a pair's held verdict. */
export function dropDraft(project: string, id: string) {
  try { for (const k of [id, id + '#images', id + '#verdict']) localStorage.removeItem(draftKey(project, k)); } catch {}
}

/** A text field's value kept in the browser per project and item, so it survives a reload; `clear` after sending. */
export function useDraft(project: string, id: string): [string, (v: string) => void, () => void] {
  const key = draftKey(project, id);
  const stored = () => { try { return localStorage.getItem(key) ?? ''; } catch { return ''; } };
  const [held, setHeld] = useState(() => ({ key, value: stored() }));
  // another project or item (the switcher, in place): its own draft, not the one held for the last
  if (held.key !== key) setHeld({ key, value: stored() });
  const value = held.key === key ? held.value : stored();
  const set = (v: string) => {
    setHeld({ key, value: v });
    try { if (v) localStorage.setItem(key, v); else localStorage.removeItem(key); } catch {}
  };
  return [value, set, () => set('')];
}
