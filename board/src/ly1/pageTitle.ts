/** T301, T537 (T838's names, T871's Knowledge; the address keeps `idea` and `project`): the browser tab's title, `<project>: <view> | Ringmaster`. The view is named as its tab in the bar (and
 *  the phone's switch and menu) names it. */
/** The Ideas list's own name (T866), on its head and its phone pill. */
export const IDEAS = 'Ideas';
/** The top's first item (T871): it holds Ideas, Build and Deploy and In-market, and is no view of its own. */
export const PRODUCT = 'Product';
export const VIEW_NAMES = { idea: 'Ideas', project: 'Build and Deploy', market: 'In-market', knowledge: 'Knowledge', metrics: 'Metrics' } as const;
/** T617: the board's word for a kind of card: an idea shows as a feature (the data keeps `idea`). */
export const kindWord = (kind: string): string => (kind === 'idea' ? 'feature' : kind);
export const viewTitle = (project: string, view: keyof typeof VIEW_NAMES): string => `${project}: ${VIEW_NAMES[view]} | Ringmaster`;
/** The view an address opens on: `?tab=idea|project|market|knowledge|metrics` (market, T820: a board with no feedback shows Project instead, Shape.tsx); the old tabs' `work` and `done` open Project, as does none. */
export function viewOf(search: string): keyof typeof VIEW_NAMES {
  const tab = new URLSearchParams(search).get('tab');
  return tab === 'idea' || tab === 'market' || tab === 'knowledge' || tab === 'metrics' ? tab : 'project';
}
