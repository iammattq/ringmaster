// T62: what an open board page reports when it hits an error (board/src/report.ts), as the server writes it to its
// journal (`journalctl --user -u ringmaster-board`): one line with the page's version, the browser and the error, then
// the stack's first lines indented. POST /api/client-error takes it (core/board/server.mjs: the board's origin rule,
// JSON only, MOST_BYTES at most, RATE per minute per page (the report's `client`: an id each page load makes), ALL_RATE
// across every page).

export const MOST_BYTES = 8 * 1024;
export const RATE = { most: 30, perMs: 60_000 };
/** Across every page: a bound however many ids a page makes up. */
export const ALL_RATE = { most: 300, perMs: 60_000 };
/** The most pages remembered at once; past it, the longest known goes first. */
export const MOST_PAGES = 500;

/** A limiter: call it with the clock; true while under `most` calls in the last `perMs`. */
export function rateLimit({ most = RATE.most, perMs = RATE.perMs } = {}) {
  let times = [];
  return (now = Date.now()) => {
    times = times.filter(t => now - t < perMs);
    if (times.length >= most) return false;
    times.push(now);
    return true;
  };
}

/**
 * A limiter per key (a page): `most` in `perMs` for each, and `all` across every key. Keys with nothing in the window are
 * forgotten; past `pages`, the oldest key goes.
 */
export function rateLimitBy({ most = RATE.most, perMs = RATE.perMs, all = ALL_RATE.most, pages = MOST_PAGES } = {}) {
  const each = new Map(), every = rateLimit({ most: all, perMs });
  return (key, now = Date.now()) => {
    for (const [k, ok] of each) if (ok.quiet(now)) each.delete(k);
    if (!each.has(key)) { if (each.size >= pages) each.delete(each.keys().next().value); each.set(key, limiter(most, perMs)); }
    const mine = each.get(key);
    if (!mine.room(now)) return false;
    if (!every(now)) return false;
    mine.take(now);
    return true;
  };
}
const limiter = (most, perMs) => {
  let times = [];
  const prune = (now) => { times = times.filter(t => now - t < perMs); };
  return { room: (now) => { prune(now); return times.length < most; }, take: (now) => times.push(now), quiet: (now) => { prune(now); return times.length === 0; } };
};

/** The page a report came from: its `client` id (board/src/report.ts), else one shared key for reports without one. */
export const clientOf = (r) => (r && typeof r.client === "string" && /^[\w-]{1,64}$/.test(r.client) ? r.client : "no-id");

// one line per field: no control characters (a report can't forge a journal line), and a length cap
const clean = (v, most) => String(v ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, most);

/**
 * The journal's text for a report, or null when it isn't one (not an object, or no message).
 * @param {unknown} r the posted JSON: { kind, message, where?, stack?, version?, page? }
 * @param {string} ua the request's user agent
 */
export function journalText(r, ua) {
  if (!r || typeof r !== "object" || Array.isArray(r) || !clean(r.message, 1)) return null;
  const kind = ["render", "error", "rejection"].includes(r.kind) ? r.kind : "error";
  const where = clean(r.where, 120), page = clean(r.page, 200);
  const head = `board: client ${kind}${where ? ` in ${where}` : ""}: ${clean(r.message, 300)} (page ${clean(r.version, 40) || "?"}${page ? ` at ${page}` : ""} · ${clean(ua, 200) || "no user agent"})`;
  const stack = String(r.stack ?? "").split("\n").map(l => clean(l, 200)).filter(Boolean).slice(0, 12).map(l => "  " + l);
  return [head, ...stack].join("\n");
}

/** T258: Safari's (and Chrome's) notice that a layout settled across frames, not a fault: reported to the journal, but no incident. Only these two wordings. */
const HARMLESS = ["ResizeObserver loop completed with undelivered notifications", "ResizeObserver loop limit exceeded"];
export const harmless = (r) => !!r && typeof r === "object" && HARMLESS.includes(clean(r.message, 300).replace(/\.$/, ""));
