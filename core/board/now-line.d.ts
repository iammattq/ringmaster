// The type of the state's `nowLine` (T1062, now-line.mjs): what the plain sentence over the Flow map and the stations'
// "Waiting for …" are both read from. Times are local ISO times of the board's computer.
import type { BoardState } from "../types";

/** What a card in flight waits for; `work`: somebody or something is on it now; `pm`: the PM's turn, as work going on;
 *  `pmLate`: it waits for the PM, who has had it past the board's limit or has a lost job of its to start again. */
export type Waits = "work" | "pm" | "pmLate" | "pc" | "you" | "checks" | "other" | "stop" | "limit";
export type PcHolder = {
  /** the longest job on the PC: whose ("Lanternfish's", "this project's") and what ("timing runs", "tests") */
  whose?: string; what?: string;
  /** when it should be done, rounded; none when there's nothing to go by */
  until?: string;
  /** only short jobs are on it, each done in minutes */
  short?: true;
  /** nothing has started on it yet: it's getting the next job ready */
  begins?: true;
};
export type NowLine = {
  /** the sentence without its ending about the designer, as of this state: for a page that doesn't make its own */
  text: string;
  /** each card from Building to Landing CI */
  waits: Record<string, Waits>;
  /** what is being done to the cards that aren't waiting, in the map's order */
  doing: ("built" | "reviewed" | "tested")[];
  /** when the board last looked at the workers, and since when it can't see them */
  seen?: string; blind?: string;
  /** the PC has not answered since */
  away?: string;
  pc?: PcHolder;
  /** finished work can't go in: somebody paused landing, or the project's own tests fail */
  landing?: "paused" | "failing";
  /** the cards in the landing queue, in the order the runner takes them; none that were sent back */
  turns?: string[];
  /** when the usage limit that stopped the workers ends, rounded up; none when the board doesn't know theirs */
  limit?: string;
  /** no work was ever planned, started or finished here */
  fresh?: true;
};
/** A job's card from core/heavy.mjs with whose it is and how long it usually takes. */
export type PcJob = {
  tree: string; label?: string; kind?: string | null; machine?: string; state?: string; later?: string | null; branch?: string;
  since?: string; startedAt?: string;
  /** the project's name, null when no project here owns it; `main`: started from its main checkout */
  project?: string | null; member?: string; main?: boolean;
  /** seconds, `usualSecs` */
  usual?: number | null;
};
export type StateWithNow = BoardState & { nowLine?: NowLine };
