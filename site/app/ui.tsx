'use client';
// levain's components the page uses, behind one client boundary (levain's index also exports client-only pieces).
import { Cluster as LevainCluster, Stack as LevainStack, Tag as LevainTag } from '@levain/ui-react';
import type { ComponentProps } from 'react';

export const Tag = (p: ComponentProps<typeof LevainTag>) => <LevainTag {...p} />;
export const Stack = (p: ComponentProps<typeof LevainStack>) => <LevainStack {...p} />;
export const Cluster = (p: ComponentProps<typeof LevainCluster>) => <LevainCluster {...p} />;
