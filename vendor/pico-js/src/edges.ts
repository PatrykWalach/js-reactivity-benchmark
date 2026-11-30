import type {
  MutableDerivedNode,
  MutableEdge,
  SourceDependents,
} from './nodes';

/**
 * Puts `edge` at the head of its source's list of dependents, so the list
 * holds the dependents from the latest link to the earliest.
 */
export function linkSourceEdge(edge: MutableEdge<SourceDependents>): void {
  const dependency = edge.dependency;
  const head = dependency.firstDependent;
  edge.previousDependent = undefined;
  edge.nextDependent = head;
  if (head !== undefined) {
    head.previousDependent = edge;
  }
  dependency.firstDependent = edge;
}

/**
 * Puts `edge` at the head of its derived dependency's list of dependents, so
 * the list holds the dependents from the latest link to the earliest.
 */
export function linkDerivedEdge(
  edge: MutableEdge<MutableDerivedNode<unknown>>,
): void {
  const dependency = edge.dependency;
  const head = dependency.firstDependent;
  edge.previousDependent = undefined;
  edge.nextDependent = head;
  if (head !== undefined) {
    head.previousDependent = edge;
  }
  dependency.firstDependent = edge;
}

/**
 * Internal invariant: the edge keeps its own links, so `unlinkAllSources` can
 * follow its `nextDependency` after the unlink. `linkSourceEdge` overwrites
 * both `previousDependent` and `nextDependent` on reuse.
 */
export function unlinkSourceEdge(edge: MutableEdge<SourceDependents>): void {
  const previous = edge.previousDependent;
  const next = edge.nextDependent;
  if (previous === undefined) {
    edge.dependency.firstDependent = next;
  } else {
    previous.nextDependent = next;
  }
  if (next !== undefined) {
    next.previousDependent = previous;
  }
}

/**
 * Internal invariant: the edge keeps its own links, so callers can follow its
 * `nextDependency` after the unlink. `linkDerivedEdge` overwrites both
 * `previousDependent` and `nextDependent` on reuse.
 */
export function unlinkDerivedEdge(
  edge: MutableEdge<MutableDerivedNode<unknown>>,
): void {
  const dependency = edge.dependency;
  const next = edge.nextDependent;
  if (dependency.beyondStop === edge) {
    dependency.beyondStop = next;
  }
  const previous = edge.previousDependent;
  if (previous === undefined) {
    dependency.firstDependent = next;
  } else {
    previous.nextDependent = next;
  }
  if (next !== undefined) {
    next.previousDependent = previous;
  }
}

/**
 * Moves `edge` strictly before `edge.dependency.beyondStop` so `edge`'s
 * dependent can become `CLEAN` while preserving the `beyondStop` invariant.
 *
 * Contract: `edge.dependency.beyondStop !== undefined`.
 */
export function moveBeforeBeyondStop(
  edge: MutableEdge<MutableDerivedNode<unknown>>,
): void {
  const dependency = edge.dependency;
  if (edge === dependency.beyondStop) {
    dependency.beyondStop = edge.nextDependent;
  }
  const previous = edge.previousDependent;
  if (previous !== undefined) {
    const next = edge.nextDependent;
    previous.nextDependent = next;
    if (next !== undefined) {
      next.previousDependent = previous;
    }
    const head = dependency.firstDependent!;
    edge.previousDependent = undefined;
    edge.nextDependent = head;
    head.previousDependent = edge;
    dependency.firstDependent = edge;
  }
}

export function unlinkAllSources(
  first: MutableEdge<SourceDependents> | undefined,
): void {
  let edge = first;
  while (edge !== undefined) {
    unlinkSourceEdge(edge);
    edge = edge.nextDependency;
  }
}
