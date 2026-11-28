/** T301: the browser tab's title, `<project>: <section> | Ringmaster`. The section is the open tab's name as the header's
 *  tab button (and the phone menu's row) shows it. */
export const TAB_NAMES = { work: 'Work board', done: 'Releases', metrics: 'Metrics' } as const;
export const pageTitle = (project: string, tab: keyof typeof TAB_NAMES): string => `${project}: ${TAB_NAMES[tab]} | Ringmaster`;
