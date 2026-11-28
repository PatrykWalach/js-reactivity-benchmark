import {
  BEYOND_DONE,
  MAYBE_DIRTY,
  CLEAN,
  DEPENDENTS_KNOWN_TO_BE_ALL_DIRTY,
  DIRTY,
  MARKED_BEYOND,
  OBSERVED,
  UNCOMPUTED,
  type MutableDerivedNode,
  type MutableEdge,
  type MutableSourceNode,
} from './nodes';

/**
 * Internal invariant: the first `markedUnneededCount` entries of
 * `markedUnneeded` are the nodes that marking took out of `CLEAN` while they
 * were unneeded, and every later entry is `undefined`. `markedUnneededCount`
 * is 0 when an outermost operation returns.
 */
export const markedUnneeded: Array<MutableDerivedNode<unknown> | undefined> =
  [];
export let markedUnneededCount = 0;

function addMarkedUnneeded(node: MutableDerivedNode<unknown>): void {
  markedUnneeded[markedUnneededCount] = node;
  markedUnneededCount += 1;
}

/**
 * Sets each entry in use to `undefined` and the count to 0, so the array keeps
 * its length and its capacity.
 */
export function clearMarkedUnneeded(): void {
  for (let index = 0; index < markedUnneededCount; index += 1) {
    markedUnneeded[index] = undefined;
  }
  markedUnneededCount = 0;
}

export function storeValue<TValue>(
  source: MutableSourceNode<TValue>,
  value: TValue,
): MutableEdge<MutableSourceNode<unknown>> | undefined {
  source.value = value;
  if (source.dependentsStatus === DEPENDENTS_KNOWN_TO_BE_ALL_DIRTY) {
    return undefined;
  }
  source.dependentsStatus = DEPENDENTS_KNOWN_TO_BE_ALL_DIRTY;
  return source.firstDependent;
}

/**
 * Marks a write's readers and every node above them. A `CLEAN` reader becomes
 * `DIRTY`, and a `CLEAN` node above becomes `MAYBE_DIRTY`. An observed node that this
 * takes out of `CLEAN` goes on the flush queue, unless marking reached it only
 * beyond another observed node: such a node is `MAYBE_DIRTY` with
 * `MARKED_BEYOND`, the change of the observed node below it puts it on the
 * flush queue, and if that node keeps its value, a read verifies it.
 */
export function markDirtyQueue<TDependency>(
  initialQueue: Array<MutableDerivedNode<unknown>> | undefined,
  first: MutableEdge<TDependency>,
): Array<MutableDerivedNode<unknown>> | undefined {
  let queue = initialQueue;
  // `held` is the latest marked lazy node with dependents, and the stack holds
  // the earlier ones, so a write that reaches one allocates no array.
  // `beyond` holds the queued observed nodes with dependents.
  let stack: Array<MutableDerivedNode<unknown>> | undefined;
  let held: MutableDerivedNode<unknown> | undefined;
  let beyond: Array<MutableDerivedNode<unknown>> | undefined;
  let edge: MutableEdge<TDependency> | undefined = first;
  while (edge !== undefined) {
    const node = edge.dependent;
    edge = edge.nextDependent;
    switch (node.status) {
      case CLEAN:
        node.status = DIRTY;
        if (node.evaluation === OBSERVED) {
          queue = queueObservedNode(queue, node);
          if (node.firstDependent !== undefined) {
            (beyond ??= []).push(node);
          }
        } else if (node.firstDependent !== undefined) {
          if (held !== undefined) {
            (stack ??= []).push(held);
          }
          held = node;
        } else if (node.firstRetain === undefined) {
          addMarkedUnneeded(node);
        }
        break;
      // Internal invariant: a `MAYBE_DIRTY` node marked its dependents when it
      // left `CLEAN`, or is observed and went on the flush queue then. One that
      // marking reached only beyond an observed node is marked again in line:
      // put on the flush queue if it is observed, walked through if it is lazy.
      case MAYBE_DIRTY:
        node.status = DIRTY;
        if ((node.flags & MARKED_BEYOND) !== 0) {
          node.flags &= ~MARKED_BEYOND;
          if (node.evaluation === OBSERVED) {
            queue = queueObservedNode(queue, node);
          } else if (node.firstDependent !== undefined) {
            if (held !== undefined) {
              (stack ??= []).push(held);
            }
            held = node;
          }
        }
        break;
      // Internal invariant: a `DIRTY` node was marked earlier. An `UNCOMPUTED`
      // node has no edge to a dependency, so no list of dependents has it.
      case DIRTY:
      case UNCOMPUTED:
        break;
    }
  }
  return held === undefined && beyond === undefined
    ? queue
    : markMaybeDirtyQueue(queue, held, stack, beyond);
}

/**
 * Marks the `CLEAN` dependents of `held` and of each node on the stack
 * `MAYBE_DIRTY`, putting each observed one on the flush queue, and the `CLEAN`
 * dependents of each node on `beyond` `MAYBE_DIRTY` with `MARKED_BEYOND`, putting
 * none on the flush queue. It continues through every node it marks. The
 * beyond walk skips a node with `BEYOND_DONE` and sets the bit on each node it
 * walks.
 */
export function markMaybeDirtyQueue(
  initialQueue: Array<MutableDerivedNode<unknown>> | undefined,
  held: MutableDerivedNode<unknown> | undefined,
  initialStack: Array<MutableDerivedNode<unknown>> | undefined,
  initialBeyond: Array<MutableDerivedNode<unknown>> | undefined,
): Array<MutableDerivedNode<unknown>> | undefined {
  let queue = initialQueue;
  let stack = initialStack;
  let beyond = initialBeyond;
  let marked: MutableDerivedNode<unknown> | undefined = held;
  while (marked !== undefined) {
    let dependentEdge = marked.firstDependent;
    while (dependentEdge !== undefined) {
      const dependent = dependentEdge.dependent;
      dependentEdge = dependentEdge.nextDependent;
      switch (dependent.status) {
        case CLEAN:
          dependent.status = MAYBE_DIRTY;
          dependent.flags &= ~MARKED_BEYOND;
          if (dependent.evaluation === OBSERVED) {
            queue = queueObservedNode(queue, dependent);
            if (dependent.firstDependent !== undefined) {
              (beyond ??= []).push(dependent);
            }
          } else if (dependent.firstDependent !== undefined) {
            if (dependentEdge === undefined) {
              dependentEdge = dependent.firstDependent;
            } else {
              (stack ??= []).push(dependent);
            }
          } else if (dependent.firstRetain === undefined) {
            addMarkedUnneeded(dependent);
          }
          break;
        case MAYBE_DIRTY:
          if ((dependent.flags & MARKED_BEYOND) !== 0) {
            dependent.flags &= ~MARKED_BEYOND;
            if (dependent.evaluation === OBSERVED) {
              queue = queueObservedNode(queue, dependent);
            } else if (dependent.firstDependent !== undefined) {
              if (dependentEdge === undefined) {
                dependentEdge = dependent.firstDependent;
              } else {
                (stack ??= []).push(dependent);
              }
            }
          }
          break;
        // Internal invariant: a lazy node that is not `CLEAN` has no `CLEAN`
        // dependents.
        case DIRTY:
        case UNCOMPUTED:
          break;
      }
    }
    marked = stack === undefined ? undefined : stack.pop();
  }
  if (beyond === undefined) {
    return queue;
  }
  marked = beyond.pop();
  while (marked !== undefined) {
    if ((marked.flags & BEYOND_DONE) !== 0) {
      marked = beyond.pop();
      continue;
    }
    marked.flags |= BEYOND_DONE;
    let dependentEdge = marked.firstDependent;
    while (dependentEdge !== undefined) {
      const dependent = dependentEdge.dependent;
      dependentEdge = dependentEdge.nextDependent;
      if (dependent.status === CLEAN) {
        dependent.status = MAYBE_DIRTY;
        dependent.flags |= MARKED_BEYOND;
        if (dependent.firstDependent !== undefined) {
          beyond.push(dependent);
        } else if (dependent.firstRetain === undefined) {
          addMarkedUnneeded(dependent);
        }
      }
    }
    marked = beyond.pop();
  }
  return queue;
}

/**
 * Marks the dependents of the observed `node`, whose refresh changed its
 * value. A `CLEAN` direct dependent becomes `DIRTY`, and each `CLEAN` node that a
 * walk through lazy nodes reaches beyond them becomes `MAYBE_DIRTY`. A `MAYBE_DIRTY`
 * node marked only beyond an observed node is marked in line. Each observed
 * node that this marks goes on `observedNodes`, and the walk does not continue
 * through it: its own refresh marks what is beyond it. A node that an earlier
 * marking reached in line has its observed dependents on a flush queue
 * already, so the walk stops at it.
 */
export function markFromChange(
  observedNodes: Array<MutableDerivedNode<unknown>>,
  node: MutableDerivedNode<unknown>,
): void {
  node.flags &= ~BEYOND_DONE;
  let stack: Array<MutableDerivedNode<unknown>> | undefined;
  let held: MutableDerivedNode<unknown> | undefined;
  let edge = node.firstDependent;
  while (edge !== undefined) {
    const dependent = edge.dependent;
    edge = edge.nextDependent;
    switch (dependent.status) {
      case CLEAN:
        dependent.status = DIRTY;
        if (dependent.evaluation === OBSERVED) {
          observedNodes.push(dependent);
        } else if (dependent.firstDependent !== undefined) {
          if (held !== undefined) {
            (stack ??= []).push(held);
          }
          held = dependent;
        } else if (dependent.firstRetain === undefined) {
          addMarkedUnneeded(dependent);
        }
        break;
      case MAYBE_DIRTY:
        dependent.status = DIRTY;
        if ((dependent.flags & MARKED_BEYOND) !== 0) {
          dependent.flags &= ~MARKED_BEYOND;
          if (dependent.evaluation === OBSERVED) {
            observedNodes.push(dependent);
          } else if (dependent.firstDependent !== undefined) {
            if (held !== undefined) {
              (stack ??= []).push(held);
            }
            held = dependent;
          }
        }
        break;
      case DIRTY:
      case UNCOMPUTED:
        break;
    }
  }
  let marked = held;
  while (marked !== undefined) {
    let dependentEdge = marked.firstDependent;
    while (dependentEdge !== undefined) {
      const dependent = dependentEdge.dependent;
      dependentEdge = dependentEdge.nextDependent;
      switch (dependent.status) {
        case CLEAN:
          dependent.status = MAYBE_DIRTY;
          dependent.flags &= ~MARKED_BEYOND;
          if (dependent.evaluation === OBSERVED) {
            observedNodes.push(dependent);
          } else if (dependent.firstDependent !== undefined) {
            if (dependentEdge === undefined) {
              dependentEdge = dependent.firstDependent;
            } else {
              (stack ??= []).push(dependent);
            }
          } else if (dependent.firstRetain === undefined) {
            addMarkedUnneeded(dependent);
          }
          break;
        case MAYBE_DIRTY:
          if ((dependent.flags & MARKED_BEYOND) !== 0) {
            dependent.flags &= ~MARKED_BEYOND;
            if (dependent.evaluation === OBSERVED) {
              observedNodes.push(dependent);
            } else if (dependent.firstDependent !== undefined) {
              if (dependentEdge === undefined) {
                dependentEdge = dependent.firstDependent;
              } else {
                (stack ??= []).push(dependent);
              }
            }
          }
          break;
        case DIRTY:
        case UNCOMPUTED:
          break;
      }
    }
    marked = stack === undefined ? undefined : stack.pop();
  }
}

function queueObservedNode(
  queue: Array<MutableDerivedNode<unknown>> | undefined,
  node: MutableDerivedNode<unknown>,
): Array<MutableDerivedNode<unknown>> {
  if (queue === undefined) {
    return [node];
  }
  queue.push(node);
  return queue;
}

export function markMaybeDirtyDependentsDirty(
  first: MutableEdge<MutableDerivedNode<unknown>> | undefined,
): void {
  let edge = first;
  while (edge !== undefined) {
    const node = edge.dependent;
    edge = edge.nextDependent;
    switch (node.status) {
      case MAYBE_DIRTY:
        node.status = DIRTY;
        break;
      case DIRTY:
      case CLEAN:
      case UNCOMPUTED:
        break;
    }
  }
}
