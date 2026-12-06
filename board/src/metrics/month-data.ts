// T471: the Month screen's numbers (Month.tsx draws them): the shared day axis, the charts' scales, the cost per
// session-hour median line, and the day readout's words. The days themselves come worked out from the server
// (core/board/month.mjs, GET /api/month); nothing here reads anything else.
import type { MonthCard, MonthDay, MonthReply } from '../../../core/types';
import { day as shortDay } from '../time';

/** The model families in their charts' order, one colour each (Month.tsx), shared by tokens and cost. */
export const FAMILIES = ['Opus', 'Fable', 'Sonnet', 'Haiku', 'Codex', 'Gemini', 'Other'] as const;
/** As the server's (month.mjs): fewer priced session-hours have no cost per session-hour; flagged above 1.5 × median. */
export const MIN_HOURS = 5, FLAG_OVER = 1.5;

/** Every chart's plot box: the same left and right margins, so a day sits at the same x in each. */
export const PAD_L = 40, PAD_R = 28;

/** A local date, YYYY-MM-DD. */
export const localDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const addDays = (day: string, n: number) => { const [y, m, d] = day.split('-').map(Number); return localDay(new Date(y!, m! - 1, d! + n, 12)); };
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 86_400_000);

/** A reply moved so its last day is `end` (the preview's sample, and the captures'); its cards' days move with it. */
export function shiftMonth(r: MonthReply, end: string): MonthReply {
  const by = daysBetween(r.end, end);
  return {
    ...r, end, since: r.since && addDays(r.since, by), days: r.days.map(d => ({ ...d, day: addDays(d.day, by) })),
    ...(r.cards ? { cards: r.cards.map(c => ({ ...c, day: addDays(c.day, by) })) } : {}),
    ...(r.cardsSince ? { cardsSince: addDays(r.cardsSince, by) } : {}),
  };
}

/** A calendar month's window: its last day (`today` in the month under way) and its day count; as month.mjs's. */
export function monthWindow(month: string, today = localDay()) {
  const [y, m] = month.split('-').map(Number);
  const end = today.slice(0, 7) === month ? today : localDay(new Date(y!, m!, 0, 12));
  return { end, days: Number(end.slice(8)) };
}

/** A reply cut to a calendar month (the preview's sample for an earlier month): moved to end on its last day, days
 *  before the sample's first not recorded. */
export function sampleMonth(r: MonthReply, month: string, today = localDay()): MonthReply {
  const { end, days: n } = monthWindow(month, today);
  const s = shiftMonth(r, end);
  const days = Array.from({ length: n }, (_, i) => addDays(end, i - n + 1)).map(day => s.days.find(d => d.day === day) ?? {
    day, recorded: false, sessionHours: 0, peak: 0, tokens: {}, cost: {}, pmCost: 0, memberCost: 0, noProject: { sessionHours: 0, tokens: 0 },
    unpriced: 0, ctxMedian: null, pricedHours: 0, costPerHour: null, flagged: false, cards: {},
  });
  return { ...s, month, days, ...(s.cards ? { cards: s.cards.filter(c => c.day.startsWith(month)) } : {}) };
}

/** The picker's choices: the trailing 30 days, then each calendar month from today's back to `since`'s. */
export const LAST_30 = 'last30';
export function monthChoices(since: string | null, today = localDay()) {
  const out = [{ value: LAST_30, label: 'Last 30 days' }];
  let [y, m] = today.split('-').map(Number) as [number, number];
  const stop = (since ?? today).slice(0, 7);
  for (let k = 0; k < 120; k++) {
    const v = `${y}-${String(m).padStart(2, '0')}`;
    if (v < stop) break;
    out.push({ value: v, label: new Date(y, m - 1, 1, 12).toLocaleDateString('en-CA', { month: 'long', year: 'numeric' }) });
    if (--m === 0) { m = 12; y--; }
  }
  return out;
}

/** The shared x axis for `n` days in `width` px: each day's column (left edge, width) and its bar (left, width, centre). */
export function xAxis(width: number, n: number) {
  const step = Math.max(0, width - PAD_L - PAD_R) / Math.max(1, n);
  const bw = step * 0.68;
  return {
    step, bw,
    col: (i: number) => PAD_L + i * step,
    bar: (i: number) => PAD_L + i * step + (step - bw) / 2,
    mid: (i: number) => PAD_L + i * step + step / 2,
  };
}
export type XAxis = ReturnType<typeof xAxis>;

/** The day ticks: every 7th day, counted back from the last, so the newest day is always labelled. */
export const ticks = (n: number) => Array.from({ length: n }, (_, i) => i).filter(i => (n - 1 - i) % 7 === 0);

/** A round top for a scale holding `max` (1, 2, 2.5 or 5 times a power of ten). */
export function niceTop(max: number) {
  if (!(max > 0)) return 1;
  const p = 10 ** Math.floor(Math.log10(max)), m = max / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * p;
}

/** The families used anywhere in the window, in FAMILIES order (`of`: tokens or cost). */
export function familiesIn(days: MonthDay[], of: 'tokens' | 'cost') {
  const used = new Set(days.flatMap(d => Object.entries(d[of]).filter(([, v]) => (v ?? 0) > 0).map(([k]) => k)));
  return [...FAMILIES.filter(f => used.has(f)), ...[...used].filter(f => !(FAMILIES as readonly string[]).includes(f)).sort()];
}

/** A day's priced cost: its families' costs, the unpriced ones out. */
export const pricedCost = (d: MonthDay) => Object.values(d.cost).reduce<number>((a, v) => a + (v ?? 0), 0);
/** Cost per session-hour as drawn: the day's own, or (hollow) the raw ratio of a day under MIN_HOURS with any priced use. */
export function costPoint(d: MonthDay): { value: number; hollow: boolean } | null {
  if (d.costPerHour !== null) return { value: d.costPerHour, hollow: false };
  return d.recorded && d.pricedHours > 0 ? { value: pricedCost(d) / d.pricedHours, hollow: true } : null;
}

/** The day selected when Month opens: the last one with a file, else the last. */
export function defaultDay(days: MonthDay[]) {
  for (let i = days.length - 1; i >= 0; i--) if (days[i]!.recorded) return i;
  return days.length - 1;
}

// ---------------------------------------------------------------- words

export const money = (v: number) => '$' + (v >= 100 ? Math.round(v).toLocaleString('en-CA') : v.toFixed(v < 10 ? 2 : 1));
/** Tokens: "840k", "12M", "1.24B". */
export function tok(v: number) {
  if (v >= 1e9) return (v / 1e9).toFixed(2) + 'B';
  if (v >= 1e6) return (v >= 1e7 ? Math.round(v / 1e6) : (v / 1e6).toFixed(1)) + 'M';
  if (v >= 1e3) return Math.round(v / 1e3) + 'k';
  return String(Math.round(v));
}
export const hours = (v: number) => String(Math.round(v * 10) / 10);
/** A context bucket's range: "100k–150k", "1M+". */
export function ctxWords(c: [number, number | null]) {
  const k = (v: number) => (v >= 1e6 ? v / 1e6 + 'M' : v / 1e3 + 'k');
  return c[1] === null ? `${k(c[0])}+` : `${k(c[0])}–${k(c[1])}`;
}
/** "Sat, Nov 28" */
export const longDay = (d: string) => new Date(d + 'T12:00:00').toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric' });
export const tickDay = shortDay;

/** The median line's label: "median $6.49 · flag above $9.74". */
export const medianWords = (median: number) => `median ${money(median)} · flag above ${money(median * FLAG_OVER)}`;

/** Member cost per card's line labels: "median $4.07", "p90 $12.39" or "p90 needs 10 cards". */
export const cardMedianWords = (median: number) => `median ${money(median)}`;
export const p90Words = (p90: number | null) => (p90 === null ? 'p90 needs 10 cards' : `p90 ${money(p90)}`);

/** The most cards a readout names with their costs; the rest are counted. */
export const READOUT_CARDS = 6;
const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;
/** A day's card parts (T495): "3 cards: sample 2, demo 1", the costliest cards with their costs, those without one.
 *  Days before cards were recorded say so; a reply without cards (before T495) has none. */
export function cardPartsOf(d: MonthDay, cards: MonthCard[] | undefined, cardsSince: string | null | undefined): ReadoutPart[] {
  if (!cards || cardsSince === undefined) return [];
  if (cardsSince === null || d.day < cardsSince) return [{ key: 'cards', text: 'cards not recorded yet', tone: 'muted' }];
  const mine = cards.filter(c => c.day === d.day);
  if (!mine.length) return [{ key: 'cards', text: 'no cards finished' }];
  const by = Object.entries(d.cards ?? {}).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const parts: ReadoutPart[] = [{ key: 'cards', text: `${plural(mine.length, 'card')}: ${by.map(([p, n]) => `${p} ${n}`).join(', ')}` }];
  const priced = mine.filter(c => c.cost !== null).sort((a, b) => b.cost! - a.cost!);
  if (priced.length) {
    const shown = priced.slice(0, READOUT_CARDS).map(c => `${c.id} ${money(c.cost!)}`), more = priced.length - shown.length;
    parts.push({ key: 'cardCosts', text: shown.join(', ') + (more > 0 ? `, ${more} more` : '') });
  }
  const unknown = mine.length - priced.length;
  if (unknown) parts.push({ key: 'cardsUnknown', text: `${unknown} without a cost`, tone: 'muted' });
  return parts;
}

export type ReadoutPart = { key: string; text: string; tone?: 'flag' | 'muted' };
/** The day readout's parts, in order (`month`: the reply, for the day's cards). */
export function readoutOf(d: MonthDay, month?: Pick<MonthReply, 'cards' | 'cardsSince'>): ReadoutPart[] {
  const parts: ReadoutPart[] = [{ key: 'day', text: longDay(d.day) }];
  const cards = cardPartsOf(d, month?.cards, month?.cardsSince);
  if (!d.recorded) return [...parts, ...cards, { key: 'none', text: 'No record for this day', tone: 'muted' }];
  parts.push({ key: 'sessions', text: `${d.peak} peak · ${hours(d.sessionHours)} session-h` });
  parts.push(...cards);
  const cost = pricedCost(d);
  parts.push({ key: 'cost', text: `${money(cost)} cost${d.pmCost > 0 ? ` · PM ${money(d.pmCost)}` : ''}` });
  if (d.costPerHour !== null) {
    const flag = d.flagged ? ` · flagged: ${[d.mainModel, d.topCard && `${d.topCard.id} ${money(d.topCard.cost)}`].filter(Boolean).join(', ')}` : '';
    parts.push({ key: 'perHour', text: `${money(d.costPerHour)}/session-h${flag}`, ...(d.flagged ? { tone: 'flag' as const } : {}) });
  } else if (d.pricedHours > 0 || d.sessionHours > 0) {
    parts.push({ key: 'perHour', text: `under ${MIN_HOURS} priced session-h: out of cost per session-h`, tone: 'muted' });
  }
  if (d.ctxMedian) parts.push({ key: 'ctx', text: `${ctxWords(d.ctxMedian)} context` });
  const models = FAMILIES.filter(f => (d.tokens[f] ?? 0) > 0).map(f => `${f} ${tok(d.tokens[f]!)}`)
    .concat(Object.keys(d.tokens).filter(f => !(FAMILIES as readonly string[]).includes(f) && d.tokens[f]! > 0).map(f => `${f} ${tok(d.tokens[f]!)}`));
  parts.push({ key: 'tokens', text: models.length ? models.join(' · ') : 'no use', tone: 'muted' });
  if (d.noProject.sessionHours > 0 || d.noProject.tokens > 0)
    parts.push({ key: 'noProject', text: `no project: ${hours(d.noProject.sessionHours)} session-h, ${tok(d.noProject.tokens)} tokens`, tone: 'muted' });
  if (d.unpriced > 0) parts.push({ key: 'unpriced', text: `${d.unpriced} unpriced ${d.unpriced === 1 ? 'reply' : 'replies'}, out of cost`, tone: 'muted' });
  return parts;
}
