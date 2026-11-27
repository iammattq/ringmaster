// The board's levain theme: Cobalt Warm (T201, D-T201theme: Cobalt Mono's warm sibling; TH1's Cobalt Mono before it),
// unless machine config `boardTheme` names another (a theme's name as levain lists it, or its index; "Cobalt Mono"
// brings back the black and white) or `?theme=` in the address does, which wins. Resolved to the index levain's
// themeManager applies; anything it can't find is Cobalt Warm.
import { baseThemesV2 } from '@levain/tokens';

/** The board's theme when nothing names one. */
export const DEFAULT_THEME = 'Cobalt Warm';
const names = () => baseThemesV2.map(t => t.name);

/** The theme index for `asked` (a name, any case, or an index, as a number or a string); the default's when there's
 *  none or it isn't one of `list` (levain's first if the default isn't there either). */
export function themeIndex(asked: string | number | null | undefined, list: string[] = names()): number {
  const fallback = Math.max(0, list.indexOf(DEFAULT_THEME));
  if (asked === null || asked === undefined || asked === '') return fallback;
  const n = typeof asked === 'number' ? asked : /^\d+$/.test(asked.trim()) ? Number(asked) : NaN;
  if (Number.isInteger(n)) return n >= 0 && n < list.length ? n : fallback;
  const i = list.findIndex(t => t.toLowerCase() === String(asked).trim().toLowerCase());
  return i < 0 ? fallback : i;
}

/** A theme's name by its index. */
export const themeName = (i: number, list: string[] = names()) => list[i] ?? '';
