// What each page of the Add a project screen is made of.
import { Notice, type NoticeProps, Stack } from '@levain/ui-react';
import type { ReactNode } from 'react';

export const muted = 'text-[var(--color-text-muted)]', small = 'type-body-sm ' + muted;
/** A page's title, and what it's about. */
export const Top = ({ title, children }: { title: string; children: ReactNode }) => (
  <Stack gap="2xs"><h1 id="add-project-title" className="type-heading-2">{title}</h1><p className={'type-body text-pretty ' + muted}>{children}</p></Stack>
);
/** Why something didn't go, or what is still off: said aloud, and as wide as the foot it's in. */
export const Said = (p: NoticeProps) => <Notice role="alert" {...p} className="self-stretch text-left [overflow-wrap:anywhere]" />;
