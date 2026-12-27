// A release's count in the map's details, and the release warning on it (T635): past 10 unreleased lines the count of what
// goes out next turns amber with a glyph, whose press says why.
import { Tooltip } from '@levain/ui-react';
import type { BoardState, DoneGroup } from '../../../core/types';
import { macDown } from '../../../core/board/release-words.mjs';
import { StatusIcon } from '../ly1/status';

type Planned = NonNullable<BoardState['releases']>['versions'][number];

/** A version's pill (T636, the Cut card's job since it left Your work): "planned"; "ready" once the PM readied it and
 *  its Mac check passed (or it has none); "Mac check" with the thinking mark while that runs, "Mac check failed" or
 *  "Mac check lost" when it went down (the PM fixes it before any tag; `title` says so); "releasing" with the thinking mark once the
 *  designer said go. `status` names which it is. */
export function pillOf(v: Planned | undefined, releasing: boolean): { status: string; label: string; title?: string; busy?: boolean } {
  if (releasing) return { status: 'releasing', label: 'releasing', busy: true };
  if (v?.status !== 'ready') return { status: 'planned', label: 'planned' };
  if (v.mac?.state === 'running') return { status: 'mac-check', label: 'Mac check', title: 'Its Mac check is running', busy: true };
  if (macDown(v)) return { status: 'mac-' + v.mac!.state, label: `Mac check ${v.mac!.state}`, title: `Its Mac check ${v.mac!.state === 'failed' ? 'failed' : 'was lost'}: the PM fixes it before the tag` };
  return { status: 'ready', label: 'ready' };
}

const cards = (n: number) => n + (n === 1 ? ' card' : ' cards');

/** The group the warning is on: the first planned version, else what no version holds. */
export const warnedGroup = (state: BoardState) =>
  state.releases?.warning ? state.doneGroups?.find(g => g.status === 'planned') ?? state.doneGroups?.find(g => g.status !== 'shipped') : undefined;

/** The warning's words for a group: the warning's own, plus the group's number when it holds fewer than the unreleased
 *  lines the warning counts (a plan needn't hold every merged card), unless the words already name it (the plans and held
 *  wordings: "v0.37.0 (2 of them)", "v0.37.0 open (2 of them)"). */
export function cautionWords(what: string, g: DoneGroup, unreleased: number | undefined): string {
  if (unreleased === undefined || g.count === unreleased) return what;
  if (g.version && new RegExp(`${g.version.replace(/\./g, '\\.')}[^.]*\\(${g.count} of them\\)`).test(what)) return what;
  return `${what} ${g.version ? `${g.version} holds ${g.count} of them.` : `${g.count} of them aren't in a release yet.`}`;
}

export function ReleaseCount({ g, state }: { g: DoneGroup; state: BoardState }) {
  const what = warnedGroup(state) === g && cautionWords(state.releases!.warning!.what, g, state.releases!.count);
  return (
    <small className="flow-count" data-release-count data-caution={what ? '' : undefined}>
      {cards(g.count)}
      {what && <Tooltip content={what} toggle data-release-caution-tip="">
        <button type="button" className="flow-caution" aria-label={`Release warning: ${what}`} data-release-caution><StatusIcon status="warning" decorative /></button>
      </Tooltip>}
    </small>
  );
}

/** The server caps a group's cards (core's DONE_SHOWN): how many more it holds than are listed. */
export const MoreCards = ({ g }: { g: DoneGroup }) => (g.count > g.cards.length ? <p className="flow-more" data-more>and {g.count - g.cards.length} more</p> : null);
