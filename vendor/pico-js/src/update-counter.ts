/**
 * The number of updates so far: calls of `writeSource` and `endWriteBatch`
 * that end outermost (batch.ts, `endUpdate`). `disposeOlderThanUpdates` reads
 * it.
 */
export let updateCount = 0;

export function incrementUpdateCount(): void {
  updateCount += 1;
}
