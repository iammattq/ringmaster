'use client';
// levain's components the page uses, behind one client boundary (levain's index also exports client-only pieces).
import { Tag as LevainTag } from '@levain/ui-react';
import type { ComponentProps } from 'react';

export const Tag = (p: ComponentProps<typeof LevainTag>) => <LevainTag {...p} />;
