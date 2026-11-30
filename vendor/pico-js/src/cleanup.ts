import { unlinkAllSources, unlinkDerivedEdge } from './edges';
import {
  clearMarkedUnneeded,
  markedUnneeded,
  markedUnneededCount,
} from './marking';
import { type CLEAN, type UNCOMPUTED, type MutableDerivedNode } from './nodes';

/**
 * Internal invariant: the cleanup queue holds one entry for each release of a
 * last retain, top-level read, recompute, or disposal that left a derived node
 * that is not `UNCOMPUTED` unneeded, also when the node already has an entry,
 * so a loop of top-level reads of a node that nothing retains adds one entry
 * per read. Each entry stays until `disposeNext` or `disposeAll` pops it, also
 * when its node became needed again.
 */
export const cleanupQueue: Array<MutableDerivedNode<unknown>> = [];

export const SCHEDULE_NOT_PENDING = 0;
export const SCHEDULE_PENDING = 1;

type ScheduleStatus = typeof SCHEDULE_NOT_PENDING | typeof SCHEDULE_PENDING;

/**
 * Whether the end of the next outermost operation calls `scheduler.schedule`
 * (schedule.ts, `scheduleIfPending`).
 */
export let scheduleStatus: ScheduleStatus =
  0 satisfies typeof SCHEDULE_NOT_PENDING;

export function addToCleanupQueue(node: MutableDerivedNode<unknown>): void {
  if (cleanupQueue.length === 0) {
    scheduleStatus = 1 satisfies typeof SCHEDULE_PENDING;
  }
  cleanupQueue.push(node);
}

/**
 * Makes the end of the next outermost operation call `scheduler.schedule`, as
 * an enqueue onto an empty cleanup queue does. `disposeOlderThanUpdates` calls
 * it when it leaves entries, because they can only age on a later update.
 */
export function requestSchedule(): void {
  scheduleStatus = 1 satisfies typeof SCHEDULE_PENDING;
}

/** Clears the pending schedule call, right before `scheduleIfPending` makes it. */
export function clearSchedulePending(): void {
  scheduleStatus = 0 satisfies typeof SCHEDULE_NOT_PENDING;
}

/**
 * Pops one entry off the cleanup queue and disposes its node if the node is
 * still unneeded and not `UNCOMPUTED`. Disposing a node puts each of its
 * derived dependencies that becomes unneeded on the cleanup queue. Returns
 * whether the cleanup queue is non-empty.
 *
 * Contract: called outside computations, batches, and `onChange` callbacks.
 */
export function disposeNext(): boolean {
  const node = cleanupQueue.pop();
  if (
    node !== undefined &&
    node.firstRetain === undefined &&
    node.firstDependent === undefined &&
    node.status !== (0 satisfies typeof UNCOMPUTED)
  ) {
    disposeNode(node, 0 satisfies typeof DISPOSE_FROM_CLEANUP_QUEUE, undefined);
  }
  if (cleanupQueue.length > 0) {
    return true;
  }
  scheduleStatus = 0 satisfies typeof SCHEDULE_NOT_PENDING;
  return false;
}

/**
 * Disposes every unneeded node on the cleanup queue, and each node that a
 * disposal leaves unneeded.
 *
 * Guarantee: after `disposeNext` returns false, and after `disposeAll`
 * returns, the cleanup queue is empty and no scheduler call is pending.
 *
 * Contract: as `disposeNext`.
 */
export function disposeAll(): void {
  while (true) {
    const node = cleanupQueue.pop();
    if (node === undefined) {
      scheduleStatus = 0 satisfies typeof SCHEDULE_NOT_PENDING;
      return;
    }
    if (
      node.firstRetain === undefined &&
      node.firstDependent === undefined &&
      node.status !== (0 satisfies typeof UNCOMPUTED)
    ) {
      disposeNode(
        node,
        0 satisfies typeof DISPOSE_FROM_CLEANUP_QUEUE,
        undefined,
      );
    }
  }
}

/** A disposal from the cleanup queue, or by `disposeIfUnneeded`. */
export const DISPOSE_FROM_CLEANUP_QUEUE = 0;
/** A disposal of a node that the marking of the running write listed. */
const DISPOSE_MARKED = 1;

type DisposalKind = typeof DISPOSE_FROM_CLEANUP_QUEUE | typeof DISPOSE_MARKED;

/**
 * Unlinks every edge of `node` and makes it `UNCOMPUTED`. Each derived
 * dependency that this leaves unneeded goes on the cleanup queue: directly via
 * `cleanupQueue.push` for `DISPOSE_FROM_CLEANUP_QUEUE` (so a drain does not
 * re-arm `scheduleStatus` mid-drain), or via `addToCleanupQueue` for `CLEAN`
 * dependencies and onto `stack` (created on the first push) for non-`CLEAN`
 * dependencies when `kind === DISPOSE_MARKED`. Returns `stack`.
 */
export function disposeNode(
  node: MutableDerivedNode<unknown>,
  kind: DisposalKind,
  initialStack: Array<MutableDerivedNode<unknown>> | undefined,
): Array<MutableDerivedNode<unknown>> | undefined {
  let stack = initialStack;
  unlinkAllSources(node.firstSourceDependency);
  let edge = node.firstDerivedDependency;
  while (edge !== undefined) {
    unlinkDerivedEdge(edge);
    const dependency = edge.dependency;
    if (
      dependency.firstDependent === undefined &&
      dependency.firstRetain === undefined
    ) {
      if (kind === (1 satisfies typeof DISPOSE_MARKED)) {
        if (dependency.status === (3 satisfies typeof CLEAN)) {
          addToCleanupQueue(dependency);
        } else {
          (stack ??= []).push(dependency);
        }
      } else {
        cleanupQueue.push(dependency);
      }
    }
    edge = edge.nextDependency;
  }
  node.firstSourceDependency = undefined;
  node.lastSourceDependency = undefined;
  node.firstDerivedDependency = undefined;
  node.lastDerivedDependency = undefined;
  node.beyondStop = undefined;
  node.status = 0 satisfies typeof UNCOMPUTED;
  node.value = undefined;
  return stack;
}

/**
 * Internal invariant: a dependency that a disposal here leaves unneeded is
 * disposed too if it is not `CLEAN`, because the same write marked it. If it
 * is `CLEAN`, it goes on the cleanup queue with its value.
 */
export function disposeMarked(): void {
  let stack: Array<MutableDerivedNode<unknown>> | undefined;
  for (let index = 0; index < markedUnneededCount; index += 1) {
    let node: MutableDerivedNode<unknown> | undefined = markedUnneeded[index];
    while (node !== undefined) {
      if (
        node.firstRetain === undefined &&
        node.firstDependent === undefined &&
        node.status !== (0 satisfies typeof UNCOMPUTED) &&
        node.status !== (3 satisfies typeof CLEAN)
      ) {
        stack = disposeNode(node, 1 satisfies typeof DISPOSE_MARKED, stack);
      }
      node = stack?.pop();
    }
  }
  clearMarkedUnneeded();
}
