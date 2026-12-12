/** T301, T537: the browser tab's title, `<project>: <view> | Ringmaster`. The view is named as its tab in the bar (and
 *  the phone's switch and menu) names it. */
export const VIEW_NAMES = { idea: 'Features', project: 'Project', metrics: 'Metrics' } as const;
/** T617: the board's word for a kind of card: an idea shows as a feature (the data keeps `idea`). */
export const kindWord = (kind: string): string => (kind === 'idea' ? 'feature' : kind);
export const viewTitle = (project: string, view: keyof typeof VIEW_NAMES): string => `${project}: ${VIEW_NAMES[view]} | Ringmaster`;
/** The view an address opens on: `?tab=idea|project|metrics`; the old tabs' `work` and `done` open Project, as does none. */
export function viewOf(search: string): keyof typeof VIEW_NAMES {
  const tab = new URLSearchParams(search).get('tab');
  return tab === 'idea' || tab === 'metrics' ? tab : 'project';
}
