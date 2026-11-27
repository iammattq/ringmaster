// How long ago, in seconds: shown with levain's RelativeTime (live) where the board draws a time, and written with
// levain's formatSpan ("45s", "12m", "3h 20m", "2d") where it's words in a string (a title, a notice). NaN for no time.
export const secondsSince = (iso?: string | null) => (iso ? (Date.now() - Date.parse(iso)) / 1000 : NaN);
/** True when `iso` is more than `hours` ago. */
export const olderThan = (iso: string, hours: number) => Date.now() - Date.parse(iso) > hours * 3600_000;
/** "22 Nov" */
export const day = (date: string) => new Date(date + (date.length === 10 ? 'T12:00:00' : '')).toLocaleDateString('en-CA', { day: 'numeric', month: 'short' });
