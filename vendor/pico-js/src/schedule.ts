import {
  cleanupQueue,
  clearSchedulePending,
  scheduleStatus,
  type SCHEDULE_PENDING,
} from './cleanup';
import { cutOff } from './age-drain';
import { disposeOlderThanUpdates } from './older-than-updates';

/**
 * `scheduler.schedule` is called with no arguments at the end of an outermost
 * operation after the cleanup queue went from empty to non-empty, or after a
 * `disposeOlderThanUpdates` that left entries. A `writeSource` to a source that
 * has no dependents, or that no computation read since the source was created
 * or last written, returns before that call. `schedule` may call `disposeAll`
 * synchronously. The default calls `disposeOlderThanUpdates(2)` once per call
 * of `schedule`, with the time of a `requestIdleCallback` callback where that
 * exists and of a 5 ms `setTimeout` task elsewhere, and requests another
 * callback or task only when that drain ran out of time before an old entry.
 * Assigning `scheduler.schedule` replaces the default.
 *
 * Contract: after a call, the scheduler calls `disposeNext` until it returns
 * false, calls `disposeAll`, or calls `disposeOlderThanUpdates` once.
 */
export const scheduler: { schedule: () => void } = {
  schedule: defaultSchedule,
};

/** The age in updates at which the default scheduler disposes a node. */
const DEFAULT_MIN_AGE = 2;
/** The time budget of one `setTimeout` task of the default scheduler. */
const TIMEOUT_DISPOSAL_MS = 5;

const DEFAULT_IDLE = 0;
const DEFAULT_SCHEDULED = 1;

type DefaultScheduleStatus = typeof DEFAULT_IDLE | typeof DEFAULT_SCHEDULED;

let defaultScheduleStatus: DefaultScheduleStatus =
  0 satisfies typeof DEFAULT_IDLE;

function defaultSchedule(): void {
  if (defaultScheduleStatus === (1 satisfies typeof DEFAULT_SCHEDULED)) {
    return;
  }
  defaultScheduleStatus = 1 satisfies typeof DEFAULT_SCHEDULED;
  if (typeof requestIdleCallback === 'function') {
    requestIdleCallback(drain);
  } else {
    setTimeout(drain, 0);
  }
}

/**
 * One drain with the idle period's time, or 5 ms in a `setTimeout` task,
 * which passes no deadline. A drain disposes at least one old entry before it
 * checks the time, so each callback that a cut-off requests makes progress. A
 * drain that leaves only young entries requests nothing: the next outermost
 * operation calls `schedule` again.
 */
function drain(deadline?: IdleDeadline): void {
  defaultScheduleStatus = 0 satisfies typeof DEFAULT_IDLE;
  if (cleanupQueue.length === 0) {
    return;
  }
  disposeOlderThanUpdates(
    DEFAULT_MIN_AGE,
    deadline ?? performance.now() + TIMEOUT_DISPOSAL_MS,
  );
  if (cutOff) {
    clearSchedulePending();
    defaultSchedule();
  }
}

/**
 * Calls `scheduler.schedule` if an enqueue onto an empty cleanup queue, or a
 * `disposeOlderThanUpdates` that left entries, asked for it. Called at the end
 * of each outermost operation.
 */
export function scheduleIfPending(): void {
  if (scheduleStatus === (1 satisfies typeof SCHEDULE_PENDING)) {
    clearSchedulePending();
    scheduler.schedule();
  }
}
