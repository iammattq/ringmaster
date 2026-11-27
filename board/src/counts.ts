// The In progress head as words (T58): "N / X" where N is the members operating now (never the PM, whose strip sits above
// them, T137; not one done and waiting on review or merge, not one stopped), X the worker pool (MP1). The name says it all.
export function progressCount(n: number, pool: number): { shown: string; ofPool: string; name: string } {
  return { shown: String(n), ofPool: ` / ${pool}`, name: `${n} workers working, pool of ${pool}` };
}
