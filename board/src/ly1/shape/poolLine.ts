import type { BoardState } from '../../../../core/types';

export function poolLine({ poolSlots, poolWhy }: Pick<BoardState, 'poolSlots' | 'poolWhy'>) {
  if (!poolSlots) return null;
  const { busy, free } = poolSlots;
  return { count: `${busy} busy · ${free} free`, reason: free ? poolWhy : undefined };
}
