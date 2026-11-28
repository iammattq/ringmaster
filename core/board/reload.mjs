// When an open board page reloads onto a new harness version (UP1). The page calls this on every state it gets and on
// a timer; it is pure, so the page and the tests share it.
//
//   reloadAction({ loaded, current, dialog, drag, unsent, inFlight, lastInputAt, now })
//     loaded       the version the page was loaded under (state.version at its first load)
//     current      state.version now
//     dialog, drag, unsent   whether a dialog is open, a drag is in progress, a text field holds unsent text
//     inFlight     whether an action or an upload is on its way to the server (its reply would land in a page that's gone)
//     lastInputAt  when the designer last pressed, typed or moved something (ms); now: the clock (ms)
//     visible, visibleSince   whether the page is in view, and since when (ms). T292: a page in view may be being read
//                  (reading touches nothing), so it reloads only as it comes into view (before anything is read) or once
//                  untouched READ_MS; a page out of view keeps the QUIET_MS rule. Left out, the page counts as out of view.
//   → "none"    same version (or either unknown): nothing to do
//   → "note"    a new version, but the designer is mid-action: show a small "updated, reload" note, don't reload
//   → "wait"    a new version and nothing open, but the designer touched the page in the last QUIET_MS: wait
//   → "reload"  a new version at a quiet moment: reload now, once the new page's assets answer (pageAssets, T62)
// Unsent text survives a reload anyway: the page keeps drafts under draftKey() in the browser's storage and restores
// them on load.

export const QUIET_MS = 2000;
/** T292: how long a page in view goes untouched before it counts as left alone, not read: 10 minutes. */
export const READ_MS = 10 * 60_000;

export function reloadAction({ loaded, current, dialog = false, drag = false, unsent = false, inFlight = false, lastInputAt = 0, now = Date.now(), quietMs = QUIET_MS, visible = false, visibleSince = 0, readMs = READ_MS }) {
  if (!loaded || !current || loaded === current) return "none";
  if (dialog || drag || unsent || inFlight) return "note";
  if (now - lastInputAt < quietMs) return "wait";
  if (!visible) return "reload";
  // in view: just come back (nothing touched since, and nothing read yet), or left alone long enough
  const since = Math.max(lastInputAt, visibleSince);
  if (lastInputAt <= visibleSince && now - visibleSince < quietMs) return "reload";
  return now - since >= readMs ? "reload" : "wait";
}

/**
 * Whether the header shows the "updated, reload" note after a check: on for "note", off for "none", and as it was for
 * "wait" (a touch in the last QUIET_MS, such as the tap on the note's own Reload, mustn't hide it; T62).
 */
export const noteAfter = (action, shown) => (action === "wait" ? shown : action === "note");

/** Where the page keeps a draft (a text field's unsent text) so it survives a reload: per project and item. */
export const draftKey = (project, itemId) => `ringmaster.draft.${project}.${itemId}`;

/**
 * The assets a built page names (its scripts, stylesheets and preloads under /assets/), from its HTML. Before a reload
 * the page asks for each (a HEAD): a reload onto a page whose script isn't there is a blank page (T62). An empty list is
 * not a page: no reload either.
 */
export function pageAssets(html) {
  const out = new Set();
  for (const m of String(html ?? "").matchAll(/<(?:script|link)\b[^>]*?\b(?:src|href)\s*=\s*["']([^"']+)["']/gi)) {
    const u = m[1];
    if (/^(\.?\/)?assets\//.test(u)) out.add("/" + u.replace(/^\.?\//, ""));
  }
  return [...out];
}

/** Whether an asset's answer is the asset: a 200 that isn't the page (an old server answers a missing file with the page). */
export const assetOk = (status, type) => status === 200 && !/^text\/html/i.test(String(type ?? ""));
