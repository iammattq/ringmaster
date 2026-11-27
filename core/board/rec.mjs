// The option a PM's rec names (T42's ledger matching), apart from the ledger so the board can mark it too (T238): one
// rule for the "Recommended" row on the board and the ledger's with/against. No node imports: the page bundles it.

const plain = t => String(t ?? "").toLowerCase().replace(/[^a-z0-9']+/g, " ").trim();
/** The lead phrase: the words before the first , . : ; ( · or dash ("Yes: a small Sonnet job" and "Yes, as HF3": "yes"). */
const head = t => plain(String(t ?? "").split(/[,.:;(·]| [-–—] /)[0]);
/** Whether `text` starts with `opt` as whole words. */
const startsWithWords = (text, opt) => text === opt || (text.startsWith(opt) && text[opt.length] === " ");

/** The listed option the PM's rec names, or null. In order: an option meaning "as recommended"; the option the rec starts
 *  with (the longest); the one option whose lead phrase is the rec's; the option the rec contains (the earliest). All on
 *  words, punctuation aside. Plain matching, never a guess: two options with the rec's lead phrase name neither. */
export function recOption(rec, options) {
  const r = plain(rec);
  if (!r) return null;
  const opts = options.map(o => ({ o, n: plain(o), h: head(o) })).filter(x => x.n);
  const as = opts.find(x => /^(as recommended|the pm's recommendation)\b/.test(x.n));
  if (as) return as.o;
  const starts = opts.filter(x => startsWithWords(r, x.n)).sort((a, b) => b.n.length - a.n.length)[0];
  if (starts) return starts.o;
  const same = opts.filter(x => x.h && x.h === head(rec));
  if (same.length === 1) return same[0].o;
  if (same.length > 1) return null;
  const within = opts.map(x => ({ ...x, at: ` ${r} `.indexOf(` ${x.n} `) })).filter(x => x.at >= 0).sort((a, b) => a.at - b.at || b.n.length - a.n.length)[0];
  return within?.o ?? null;
}
