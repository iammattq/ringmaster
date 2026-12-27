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

/** What the page is doing: looking, which can be left, or making a change, which can't. One at a time. */
export type Busy = '' | 'look' | 'now';
export const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-CA')} ${n === 1 ? one : many}`;
export const size = (n: number) => { const [d, unit] = n >= 1e9 ? [1e9, 'GB'] : n >= 1e6 ? [1e6, 'MB'] : [1e3, 'KB']; return n < 1e3 ? count(n, 'byte') : `${(n / d).toLocaleString('en-CA', { maximumFractionDigits: n / d < 10 ? 1 : 0 })} ${unit}`; };
