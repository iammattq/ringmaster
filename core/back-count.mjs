// The number of send-backs in the PM's words, held to the metrics log: a merge question's (`ringmaster ask`, T925) and,
// with the same reading, the PM's chat at its Stop (core/pm-guard.mjs, T964: it told the designer twice that T936 had been
// sent back four times, counting safety rounds; the log had none).
import { BACK_WHY } from "./metrics-events.mjs";
import { ownWords } from "./pm-asks.mjs";

/** The send-backs `events` (readEvents) has for `branch`, oldest first, without the harness's rebase notices. One send-back
 *  of a branch with several cards is a line for each, all at one time and for one reason: counted once. With `code`, only
 *  that card's, picked out before the lines are made one, and those logged with no card. */
export const backsOf = (events, branch, code) => [...new Map(events.filter(e => e?.kind === "back" && e.branch === branch && !e.notice && (!code || !e.code || e.code.toLowerCase() === code.toLowerCase())).map(b => [`${b.at} ${b.why}`, b])).values()];

/**
 * T925 (D-T915m said one send-back with two logged, D-T907m three with four): why a merge question's words can't go up with
 * the number of send-backs they state, or "". Every send-back logged for the branch counts, the designer's own too.
 * Many cards are about send-backs, so a number is read only where the questions that went up state their own branch's:
 * after its review in the same sentence ("Review passed after two send-backs"), after the card ("This card has had", "It
 * was", or one of `codes`), or opening the sentence ("One send-back (a typo)", "Sent back twice, then passed"). Not in a
 * rule ("I ask you after three send-backs", "Review stops at three send-backs"), a sentence that names another card, another
 * count ("3 of 550 past send-backs") or a stretch ("three times since your Good").
 * A plain number must be the log's. Parts ("one send-back for pictures", "two review send-backs") with no plain number
 * beside them must add up to it, and never to more. "More than three" needs four, "at least three" and "past three" (the playbook's limit) three.
 */
export function backsRefusal(text, backs, codes = []) {
  const words = { no: 0, zero: 0, one: 1, single: 1, once: 1, two: 2, twice: 2, three: 3, thrice: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };
  const N = "\\d+|no|zero|one|single|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve", all = String(text ?? "");
  const stated = new RegExp(`(?:\\b(past|over|more than|at least)\\s+|(?<![\\w,.]))(${N})\\s+((?:(?!(?:an?|the|to|on|per|for|in|more|past|real|old)\\b)[\\w'-]+\\s+){0,2}?)send-?\\s?backs?\\b`
    + `|\\bsent\\s+(?:(?:it|this|(?:the|this)\\s+(?:card|branch))\\s+)?back\\s+(?:(once|twice|thrice)\\b|(${N})\\s+times?\\b)`, "gi");
  const has = who => new RegExp(`(?:${who})\\s+(?:is|was|were|has|had|took|needed)(?:\\s+(?:had|been|taken))?(?:\\s+already)?\\s*$`, "i");
  const card = has(["\\bthis(?:\\s+(?:card|branch|one))?", ...codes.map(c => `\\b${c}`)].join("|")), it = has("\\bthere|\\bit|\\bthe\\s+(?:card|branch)");
  const said = [];
  let rest = all; // the text without the numbers read so far
  for (const m of all.matchAll(stated)) {
    const before = all.slice(0, m.index).split(/[.!?]\s|\n/).at(-1), after = all.slice(m.index + m[0].length);
    if (new RegExp(`\\b(?:${N}|out|most|many|some|none|all)\\s+of\\s*$`, "i").test(before) || /\b(?:asks?|when|whenever|if|until|counts?|every|each|would|stops?|ends?|allows?|refuses|waits)\b|\bat\s*$/i.test(before) || /^(?:,\s*\d|\s+(?:since|(?:on|per)\s+(?:a|any|each|one)?\s*card)\b)/i.test(after)) continue;
    const opens = /^[\s\-*(]*(?:merge:)?\s*$/i.test(before) && /^\s*(?:$|[,(:;.)]|(?:used|so far|then|and|plus|for|by|over)\b)/i.test(after);
    // a sentence that names another card ("D-T915m's review passed after one send-back") is about that one, unless "this
    // card" or its own code has the number
    const own = (before.match(/\bT\d+/gi) ?? []).every(c => codes.some(o => o.toLowerCase() === c.toLowerCase()));
    if (!opens && !card.test(before) && !(own && (/\breview(?:s|ed|er|ers)?\b|\bpassed\b|\bhas\s+(?:already\s+)?been\s*$/i.test(before) || it.test(before)))) continue;
    const n = (m[2] ?? m[4] ?? m[5]).toLowerCase();
    said.push({ words: m[0].trim(), n: words[n] ?? Number(n), least: m[1], part: !!m[3]?.trim() || /^\s+(?:for|by|over|from)\b/i.test(after),
      // "two for review, one send-back for pictures": the first number isn't read, so there is no sum to hold to the log
      more: new RegExp(`\\b(?:${N})\\s+(?:(?:for|by|from)\\b|(?:review|designer|checks?|pictures?|conflict)\\b(?!\\s+(?:rounds?|passes)))`, "i").test(rest.slice(m.index - before.length, m.index)) });
    rest = rest.slice(0, m.index) + " ".repeat(m[0].length) + rest.slice(m.index + m[0].length);
  }
  const logged = backs.length, plain = said.filter(x => !x.least && !x.part), parts = said.filter(x => !x.least && x.part && x.n > 0); // "no designer send-backs" adds nothing
  const sum = parts.reduce((n, x) => n + x.n, 0);
  const wrong = said.find(x => x.least && logged < x.n + (/^(?:more|over)/i.test(x.least) ? 1 : 0)) ?? plain.find(x => x.n !== logged) ?? parts.find(x => x.n > logged)
    ?? (sum > logged || (sum < logged && parts.length && !plain.length && !parts.some(x => x.more)) ? parts[0] : null);
  if (!wrong) return "";
  const why = Object.entries(Object.groupBy(backs, b => b.why ?? "no reason logged")).map(([w, l]) => `${l.length} ${w}`).join(", ");
  return `it says "${wrong.words}", but the log has ${logged} send-back${logged === 1 ? "" : "s"} for this branch${why ? ` (${why})` : ""}. Say ${logged}`;
}

/** The branches card `code` was started on or sent back on, by `events`, the newest last. */
export function branchesOf(events, code) {
  const out = new Set();
  for (const e of events) if (e?.branch && ((e.kind === "launched" && e.codes?.includes?.(code)) || (e.kind === "back" && e.code === code))) { out.delete(e.branch); out.add(e.branch); }
  return [...out];
}

// a card's code (T936, S42, T667a), marked in the text first: the patterns below don't mind case, and "eng5" is no card.
// Nor is "M2" or "UTF8": T, S and PR are cards' letters, and any other the log has a card with
const MARK = "\uE000", CODE = `${MARK}[A-Z]{1,4}\\d+[a-z]?\\b`;
const N = "(?:\\d+|no|zero|one|single|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)";
// a count as backsRefusal reads one: "three send-backs", "sent back three times"
const COUNT = `(?<![\\w,.])${N}\\s+send-?\\s?backs?\\b|\\bsent\\s+back\\s+(?:once\\b|twice\\b|thrice\\b|${N}\\s+times?\\b)`;
// and one that names its reasons: "three review send-backs", "three send-backs from review and the designer", "sent back twice by review"
const WHY = `(?:${BACK_WHY.map(w => w.replace(/s$/, "")).join("|")})(?:s|ers?)?(?:['’]s)?\\b`, AND = "(?:\\s*,\\s*(?:and\\s+)?|\\s+and\\s+|\\s*&\\s*)(?:the\\s+)?";
const NOUN = "(?:\\s+(?:notes?|comments?|findings?|changes|fix(?:es)?|failures?|questions?))?", MORE = `(?:${AND}${WHY}${NOUN}(?=\\s*(?:$|[,;:.!?)]|and\\b)))*`;
const REASONED = `(?<![\\w,.])${N}\\s+${WHY}(?:${AND}${WHY})*\\s+send-?\\s?backs?\\b|(?:${COUNT})(?:,?\\s+(?:all|both))?\\s+(?:for|by|over|from)\\s+(?:the\\s+)?${WHY}${NOUN}${MORE}`;
const spaces = m => " ".repeat(m.length);
// a count, with what stands around it, that isn't the card's number so far
const ANY = `(?:${REASONED}|(?<![\\w,.])${N}\\s+(?:[\\w'-]+\\s+){0,2}?send-?\\s?backs?\\b|${COUNT})`;
const NOT_ITS = [
  // some of them, or a stretch: "two send-backs that count toward the three", "sent back once today", "one send-back before the rebase"
  `${ANY}(?=\\s+(?:that\\s+(?:do(?:es)?(?:n['’]t|\\s+not)?\\s+)?count|toward|counting|today|yesterday|tonight|this\\s+(?:morning|afternoon|evening|week)|in\\s+the\\s+last|(?:before|after|when|while)\\s+\\w+`
    // what send-backs do or are, the rule too; several cards' together: "one send-back no longer moves edits", "three send-backs is the limit"
    + `|no\\s+longer|is|are|counts?|means?|between\\s+them|we)\\b)`,
  // "two counting send-backs", "one pending send-back", "may get one send-back"
  `(?<![\\w,.])${N}\\s+(?:[\\w'-]+\\s+)?(?:counting|pending|queued|possible|non-\\w+)\\s+(?:\\w+\\s+)?send-?\\s?backs?\\b`,
  `\\b(?:may|might|could|can|should)\\s+(?:\\w+\\s+){0,3}?${ANY}`,
  // another thing's: "a bug where it was sent back twice", "the old one, which has been sent back twice", "its sibling took three send-backs"
  `(?<!${CODE},?\\s+)\\b(?:where|which|whose)\\s+(?:[\\w'-]+\\s+){0,4}?${ANY}`,
  `(?<!\\b(?:is|was)\\s+)\\b(?:(?:the|its|an?)\\s+(?:next|other|previous|last|old|older|earlier|first|second)\\s+(?:card|one|branch)|another\\s+(?:card|one|branch)|its\\s+sibling)\\b(?:(?!${CODE})[^;])*?${ANY}`,
].join("|");
/**
 * T964: why the PM's chat message can't stand with the send-backs it gives a card, or "". Each sentence that names a card
 * before its count is read as a question about that card (backsRefusal), against the card's own send-backs on its branch.
 * A card worked on several branches is refused only when the number fits none of them nor all together. A count that
 * names its reasons ("three send-backs from review", "no review send-backs") is held to those reasons' alone.
 * It is a nudge on plain wording, not a gate: words it can't read pass, since a false refusal would have the PM "correct" a
 * right number. Not read: what the message quotes, what the PM says it said before ("I told you T936 had been sent back four
 * times", put right in the next sentence), a plan ("I'll send it back in one send-back"), one more ("sent back once more"),
 * the rule ("three send-backs is the limit"), some of them, a stretch or another thing's (NOT_ITS), and a card with no branch in the log (`unknown(code)` hears of it).
 */
export function chatBacksRefusal(text, events, unknown = () => {}) {
  const re = (r, flags = "gi") => new RegExp(r, flags);
  const letters = new Set(["T", "S", "PR", ...events.flatMap(e => [e?.code, ...(Array.isArray(e?.codes) ? e.codes : [])]).map(c => /^[A-Z]{1,4}(?=\d)/.exec(c ?? "")?.[0]).filter(Boolean)]);
  const card = re(`(?<![\\w-])(?:${[...letters].join("|")})\\d+[a-z]?\\b`, "g");
  for (const line of ownWords(text).replace(/[*_]/g, "").split(/(?<=[.!?]\)?)\s+|\n/)) {
    if (!/back/i.test(line)) continue;
    const s = line.replace(card, `${MARK}$&`)
      // "T887 (the alarms) has been sent back twice", "T887, the alarms: sent back twice", "The alarms (T887): two send-backs"
      .replace(re(`(${CODE})\\s*\\((?![^)]*\\bback)[^)]*\\)`), "$1")
      .replace(re(`^(?:\\W*(${CODE})(?:\\s*[,–—-](?:(?!${CODE})[^:])*)?|[^:]*?(${CODE})\\)?)\\s*:\\s+(?=${COUNT}|${REASONED})`), (_, a, b) => `${a ?? b} was `)
      // "has now been sent back", "T936 sent back twice", "T936's been"
      .replace(/\b(has|had|was|is|been)\s+(?:(?:now|since|also|only|just|actually|already|so far)\s+)+/gi, "$1 ")
      .replace(re(`(${CODE})(?:['’]s\\s+(?=been\\b))`), "$1 has ").replace(re(`(${CODE})\\s+(?=sent\\s+back\\b)`), "$1 was ")
      // a plan, up to the clause that isn't one ("I'll update the board, but T936 has been sent back twice")
      .replace(/(?:\b(?:will|going to)|['’]ll)\b.*?(?=;|[,:(–—]?\s+(?:but|because|since|as|though|although|while)\b|,\s+(?:and|so)\b|\s[–—]\s|$)/gi, "")
      .replace(/\bback\s+(?:once|one time)\s+(?:more|again)\b/gi, "back")
      .replace(re(NOT_ITS), spaces)
      // the rule
      .replace(re(`(?<=(?:^|[;,:])\\s*(?:(?:and|but)\\s+)?after\\s+)(?:${COUNT})(?=,?\\s+(?:I|you|we|the\\s+designer)\\b)`), spaces);
    for (const code of new Set((s.match(re(CODE)) ?? []).map(c => c.slice(1)))) {
      const at = s.search(re(`${MARK}${code}\\b`, ""));
      if (/\bI(?:'d|\s+had)?\s+(?:\w+\s+)?(?:told|said|wrote|claimed|counted|called|posted)\b/i.test(s.slice(0, at))) continue;
      // not the card's: a count before its name ("It had one send-back, but T940 had two"), or on another ("two send-backs on T940")
      const own = s.slice(0, at).replace(re(`${REASONED}|${COUNT}`), spaces).replace(/back/gi, "") + s.slice(at).replace(re(`(?:${REASONED}|${COUNT})(?=\\s+(?:on|for|of|to)\\s+(?!${MARK}${code}\\b)${CODE})`), spaces);
      // ask's reading knows only T cards: this card goes to it as T1, any other as T0
      const read = (t, backs) => backsRefusal(t.replace(re(CODE), c => (c.slice(1) === code ? "T1" : "T0")), backs, ["T1"]);
      const branches = branchesOf(events, code);
      if (!branches.length) { if (read(own, []) || read(own, [{}])) unknown(code); continue; }
      // a branch can carry other cards: only this one's send-backs, and those logged with no card
      const each = branches.map(b => backsOf(events, b, code)), sets = [...each, each.flat()], last = each.at(-1);
      const others = re(`(?:${REASONED}|${COUNT})(?:\\s*[,:(–—]|\\s+(?:and|with|plus|including)\\b)*\\s*`);
      for (const { 0: words, index } of own.matchAll(re(REASONED))) {
        const whys = BACK_WHY.filter(w => re(`\\b${w.replace(/s$/, "")}`).test(words)), of = l => l.filter(x => whys.includes(x.why));
        // read on its own ("six send-backs, three review send-backs among them" is six, and three from review); ask's
        // reading leaves a zero of one reason alone, so a zero is put to it as a number no log has
        const zero = /\b(?:no|zero|0+)\b/i, none = zero.test(words);
        const alone = own.slice(0, index).replace(others, "") + (none ? words.replace(zero, "999") : words) + own.slice(index + words.length).replace(others, " ");
        if (sets.every(l => !(none && !of(l).length) && read(alone, of(l)))) {
          const n = of(last).length;
          return `${code} (${branches.at(-1)}): it says "${words}", but the log has ${n} send-back${n === 1 ? "" : "s"} for ${whys.join(" and ")} on this branch, of ${last.length} in all. Say ${n}`;
        }
      }
      const rest = own.replace(re(REASONED), spaces), wrong = read(rest, last);
      if (wrong && sets.every(l => read(rest, l))) return `${code} (${branches.at(-1)}): ${wrong}`;
    }
  }
  return "";
}
