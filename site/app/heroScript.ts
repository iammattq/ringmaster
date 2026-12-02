// The hero's script: what each member's terminal prints, and the questions they ask in turn (T368's hero.js, typed).
export type Member = 'eng1' | 'eng2' | 'eng3';
export const MEMBERS: Member[] = ['eng1', 'eng2', 'eng3'];
/** A line of Claude Code output: its kind (a action, s says, d dim, g added, r removed, y waiting, u from you) and text. */
export type Line = [string, string];
export interface Job { dir: string; branch: string; files: string[]; says: string[]; steps: string[]; code: [string, string][] }
export interface Question { id: string; m: Member; task: string; q: string; why: string; a: string[]; then: string }

/** Whether `m` takes a turn to ask: everyone while every terminal shows; once some are hidden (the phone, T380), only
 * the hidden ones, so the terminal glimpsed behind the board keeps streaming. */
export function canAsk(m: Member, hidden: (m: Member) => boolean) { return MEMBERS.every(x => !hidden(x)) || hidden(m); }

/** A seeded random: the same run every load. */
export function seeded(seed = 7) { return () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; }; }

export const JOBS: Record<Member, Job> = {
  eng1: { dir: 'src/album', branch: 'feature/t4-album-pages', files: ['src/album/AlbumPage.tsx', 'src/album/Sleeve.tsx', 'src/album/Story.tsx', 'src/album/tracklist.ts', 'src/album/album.css'],
    says: ['The sleeve now fills the column above 1024px. Next: the story block.', 'Tracklist reads from the release, not the cache. Moving on to the credits.', 'Story text wraps at 64 characters now. Checking the phone layout.'],
    steps: ['step 2 of 4: the sleeve, larger', 'step 3 of 4: the story under the record'],
    code: [['const size = wide ? 520 : 320', 'const size = wide ? 640 : 360'], ['<Sleeve src={release.art} />', '<Sleeve src={release.art} size={size} priority />'], ['tracks.map(t => t.title)', 'tracks.map(t => `${t.n}. ${t.title}`)']] },
  eng2: { dir: 'src/letter', branch: 'feature/t2-weekly-letter', files: ['src/letter/schedule.ts', 'src/letter/compose.ts', 'src/letter/template.html', 'src/letter/send.ts'],
    says: ['The letter lists new releases from artists on your shelf. Wiring up the send.', 'Unsubscribe link goes in the footer. Writing the test for it.'],
    steps: ['step 2 of 3: what goes in the letter'],
    code: [['const day = DEFAULT_DAY', "const day = user.letterDay ?? 'friday'"], ['items.slice(0, 10)', 'items.slice(0, 12).sort(byRelease)'], ['subject: "New this week"', 'subject: `New on your shelf: ${items.length}`']] },
  eng3: { dir: 'src/dates', branch: 'feature/t5-time-zones', files: ['src/dates/format.ts', 'src/dates/zone.ts', 'src/release/ReleaseDate.tsx', 'src/dates/format.test.ts'],
    says: ['Release dates use the reader\'s time zone now. Adding a test for midnight.', 'Midnight releases round to the right day. Running the full suite.'],
    steps: ['step 1 of 3: read the time zone from the browser'],
    code: [['new Date(r.date).toDateString()', 'formatInZone(r.date, zone)'], ["const zone = 'UTC'", 'const zone = Intl.DateTimeFormat().resolvedOptions().timeZone'], ['return d.toISOString()', 'return d.toLocaleDateString(locale, { timeZone: zone })']] }
};


// one burst of Claude Code output: [class, text] lines
export function burst(j: Job, rnd: () => number): Line[] {
  const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)];
  const f = pick(j.files), L: Line[] = [], n = 20 + Math.floor(rnd() * 180), c = pick(j.code), r = rnd();
  if (r < 0.12) L.push(['u', '> ' + pick(j.steps)]);
  if (r < 0.35) L.push(['y', '✻ Thinking…']);
  if (r < 0.55) {
    L.push(['a', 'Read(' + f + ')'], ['d', '  ⎿  Read ' + (40 + Math.floor(rnd() * 200)) + ' lines']);
    L.push(['a', 'Update(' + f + ')'], ['d', '  ⎿  Updated ' + f + ' with ' + (2 + Math.floor(rnd() * 14)) + ' additions and ' + (1 + Math.floor(rnd() * 6)) + ' removals']);
    L.push(['d', '      ' + n + '    import { use } from "react"'], ['r', '      ' + (n + 1) + ' -  ' + c[0]], ['g', '      ' + (n + 1) + ' +  ' + c[1]], ['d', '      ' + (n + 2) + '    }']);
  } else if (r < 0.8) {
    L.push(['a', 'Bash(pnpm vitest run ' + j.dir + ')']);
    j.files.slice(0, 3).forEach(function (x) { L.push(['d', '  ⎿  ✓ ' + x.replace(/\.(tsx?|css|html)$/, '.test.ts') + ' (' + (3 + Math.floor(rnd() * 12)) + ' tests) ' + (80 + Math.floor(rnd() * 400)) + 'ms']); });
    L.push(['g', '     Test Files  ' + (3 + Math.floor(rnd() * 5)) + ' passed'], ['g', '     Tests  ' + (18 + Math.floor(rnd() * 40)) + ' passed']);
  } else if (r < 0.9) {
    const h = Math.floor(rnd() * 0xffffff).toString(16).padStart(6, '0');
    L.push(['a', 'Bash(git commit -m "' + pick(j.says).split('.')[0].toLowerCase() + '")'], ['d', '  ⎿  [' + j.branch + ' ' + h + '] 2 files changed']);
  } else {
    L.push(['a', 'Grep("' + c[0].split(/[ (.]/)[0] + '", ' + j.dir + ')'], ['d', '  ⎿  Found ' + (2 + Math.floor(rnd() * 9)) + ' files']);
  }
  L.push(['s', pick(j.says)]);
  return L;
}

export const QUESTIONS: Question[] = [
  { id: 'D8', m: 'eng2', task: 'T2', q: 'Weekly letter: one letter, or one per artist?', why: 'One letter on Friday means fewer emails.', a: ['One letter on Friday', 'A letter per artist'], then: 'One letter, on Fridays. Building the schedule.' },
  { id: 'D9', m: 'eng1', task: 'T4', q: 'Album pages: sleeve first, or tracklist first?', why: 'Most people come for the sleeve.', a: ['Sleeve first', 'Tracklist first'], then: 'Sleeve first, tracklist under it. Updating the layout.' },
  { id: 'D10', m: 'eng3', task: 'T5', q: 'Dates: show "Friday", or "29 Nov"?', why: 'Day names read faster for this week.', a: ['"Friday" this week, dates after', 'Always the date'], then: 'Day names this week, dates after that. Writing the test.' }
];
