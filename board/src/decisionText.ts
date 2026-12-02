// The designer's decisions against the PM's recommendation, in words (T42): a release's line and each decision's bucket.
import type { Bucket, DecisionCounts } from '../../core/types';

/** "Decisions: 18 with the PM · 3 against · 4 your own" (+ " · 2 with no rec on record"); only no-rec ones: "Decisions: 5 with no rec on record". */
export function decisionsLine(c: DecisionCounts) {
  const none = c.none ? `${c.none} with no rec on record` : '';
  if (c.with + c.against + c.own === 0) return `Decisions: ${none}`;
  return `Decisions: ${c.with} with the PM · ${c.against} against · ${c.own} your own${none ? ' · ' + none : ''}`;
}

/** A decision's quiet word: "with the PM", "against the PM", "your own"; no rec on record: "". */
export const bucketWords = (b?: Bucket) => (b === 'with' ? 'with the PM' : b === 'against' ? 'against the PM' : b === 'own' ? 'your own' : '');

/** An answer as the designer reads it (T382): without its images' line, the absolute paths the PM opens. The answers file
 *  has it as the text's last line ("\nImages: ..."), decided.md's line as its end (" · Images: ..."). */
export const answerWords = (a: string) => a.replace(/(?:\n| · )Images: [^\n]*$/, '');
