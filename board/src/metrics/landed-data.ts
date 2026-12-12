// T525: the words for done to main (GET /api/landed, core/board/landed.mjs) on Metrics: the Releases tile's value and
// the Month chart's readout. Times keep a no-break space inside ("2 h 19 min"), so a line never splits one.
import type { LandedDay, LandedReply, LandedSum } from '../../../core/types';
import { localDay } from './month-data';

const NB = ' ';
/** "22 min", "2 h 19 min", "3 h", with no-break spaces. */
export function minutes(m: number) {
  const r = Math.round(m);
  if (r < 60) return `${r}${NB}min`;
  const h = Math.floor(r / 60), left = r % 60;
  return left ? `${h}${NB}h ${left}${NB}min` : `${h}${NB}h`;
}
/** "1 round", "1.5 rounds". */
export const rounds = (r: number) => `${Math.round(r * 10) / 10}${NB}${r === 1 ? 'round' : 'rounds'}`;

/** A day's readout in Month: "done to main 21 min · 2.5 rounds · 15 landed (7 skipped)", then T533's split and slowest
 *  tenth when it has them ("· done to go 9 min · go to main 13 min · slowest tenth 48 min"), "· done to go not recorded
 *  yet" when no measured card's go is in the queue's log, "· no usable go time" when the only gos fall outside done to
 *  merge (T550); none landed, or not recorded. */
export function dayWords(d: LandedDay | undefined) {
  if (!d?.recorded) return 'done to main not recorded';
  if (!d.landed) return 'none landed on main';
  const skipped = d.skipped ? ` (${d.skipped} skipped, no done time)` : '';
  if (d.minutes === null || d.rounds === null) return `${d.landed} landed on main${skipped}`;
  const bad = d.split?.badGo ?? 0;
  const split = splitPart(d) ? splitPart(d) + (bad ? ` (${bad} with no usable go time left out)` : '')
    : d.split && !d.split.measured && d.measured ? (bad ? 'no usable go time' : 'done to go not recorded yet') : '';
  const more = [split, d.tenth != null ? `slowest tenth ${minutes(d.tenth)}` : ''].filter(Boolean).map(p => ` · ${p}`).join('');
  return `done to main ${minutes(d.minutes)} · ${rounds(d.rounds)} · ${d.landed} landed${skipped}${more}`;
}

/** "done to go 9 min · go to main 13 min"; "" with no card's go known. */
const splitPart = (s: LandedSum) =>
  s.split?.doneToGo != null && s.split.goToMain != null ? `done to go ${minutes(s.split.doneToGo)} · go to main ${minutes(s.split.goToMain)}` : '';

const cards = (n: number) => `${n} ${n === 1 ? 'card' : 'cards'}`;

/** T533: the split at the go and the slowest tenth for a release, beside its done to main (Releases):
 *  "done to go 9 min · go to main 13 min · slowest tenth 48 min", each part saying so when it has nothing:
 *  the split "not recorded yet" when no card's go is in the queue's log, "no usable go time" when the gos it has fall
 *  outside done to merge (T550), the slowest tenth needing 5 cards. */
export function releaseWords(s: LandedSum | undefined) {
  if (!s?.recorded) return 'done to go, go to main and slowest tenth not recorded yet';
  if (!s.measured) return 'no card with a done time landed: done to go, go to main and slowest tenth not recorded yet';
  const no = s.split?.noGo ?? 0, bad = s.split?.badGo ?? 0;
  const left = [no ? `${cards(no)} with no go time` : '', bad ? `${no ? bad : cards(bad)} with no usable go time` : ''].filter(Boolean).join(' and ');
  const split = splitPart(s) ? splitPart(s) + (left ? ` (${left} left out)` : '')
    : bad ? `done to go and go to main: no usable go time (${bad === 1 ? '1 card’s go before its done or after its merge' : `${bad} cards’ go before their done or after their merge`}${no ? `, ${cards(no)} with no go time` : ''})`
    : 'done to go and go to main not recorded yet: no card here landed through the queue’s log';
  const tenth = s.tenth != null ? `slowest tenth ${minutes(s.tenth)}` : `slowest tenth needs 5 cards (${s.measured} so far)`;
  return `${split} · ${tenth}`;
}

const ON: Record<string, string> = { pc: 'on the PC', checks: 'on its checks', reviewer: 'on its review', member: 'on its member’s fix' };
/** T533: "Waiting now: 1 card, 70 min, on its checks"; several: "2 cards: T12 70 min on its checks · T14 …"; none: "none
 *  past the 60 min limit". */
export function waitingWords(w: LandedReply['waiting'] | undefined) {
  if (!w) return 'Waiting now: not read';
  const c = w.cards;
  if (!c.length) return `Waiting now: none past the ${minutes(w.limit)} limit`;
  const on = (x: (typeof c)[number]) => ON[x.on] ?? `on ${x.on}`;
  if (c.length === 1) return `Waiting now: 1 card, ${c[0]!.code}, ${minutes(c[0]!.mins)}, ${on(c[0]!)}`;
  return `Waiting now: ${c.length} cards past the ${minutes(w.limit)} limit: ${c.map(x => `${x.code} ${minutes(x.mins)} ${on(x)}`).join(' · ')}`;
}

/** A reply moved so `today` is `end` (the preview's sample, and the captures'). */
export function shiftLanded(r: LandedReply, end = localDay()): LandedReply {
  const by = Math.round((Date.parse(end + 'T12:00:00Z') - Date.parse(r.today + 'T12:00:00Z')) / 86_400_000);
  const move = (day: string) => { const [y, m, d] = day.split('-').map(Number); return localDay(new Date(y!, m! - 1, d! + by, 12)); };
  return {
    ...r, today: end, since: r.since && new Date(Date.parse(r.since) + by * 86_400_000).toISOString(),
    baseline: { ...r.baseline, day: move(r.baseline.day) }, days: r.days.map(d => ({ ...d, day: move(d.day) })),
  };
}
