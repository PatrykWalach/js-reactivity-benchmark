// Adapter for @isograph/pico-js (vendored, see vendor/pico-js/README.md).
// pico-js is not published and cannot be installed as a monorepo subpath, so
// the engine sources are vendored under vendor/pico-js.
//
// pico-js frees unneeded nodes on an idle budget by default. This benchmark
// keeps an entire graph alive for the duration of a workload, so the engine's
// scheduler is disabled and nodes are freed in withBuild's disposal instead
// (the documented "free only when you choose" mode).
import {
  createDerivedNode,
  createSourceNode,
  disposeAll,
  endWriteBatch,
  readDerived,
  readDerivedNode,
  readSource,
  releaseRetain,
  retainDerivedNode,
  scheduler,
  startWriteBatch,
  writeSource,
  type CallingNode,
  type Retain,
} from "@isograph/pico-js";
import { retain as retainCleanup } from "../util/cleanup";
import { ReactiveFramework } from "../util/reactiveFramework";

scheduler.schedule = () => {};

let callingNode: CallingNode | undefined;
let pendingRetains: Retain<unknown>[] = [];

export const picoJsFramework: ReactiveFramework = {
  name: "pico-js",
  signal: (initialValue) => {
    const node = createSourceNode(initialValue);
    let value = initialValue;
    return {
      write: (v) => {
        // pico-js requires sources to be updated only when the value changes.
        if (v === value) return;
        value = v;
        writeSource(node, v);
      },
      read: () => {
        if (callingNode !== undefined) return readSource(callingNode, node);
        return value;
      },
    };
  },
  computed: (fn) => {
    const node = createDerivedNode((current) => {
      const prev = callingNode;
      callingNode = current;
      try {
        return fn();
      } finally {
        callingNode = prev;
      }
    });
    let retain: Retain<unknown> | undefined;
    return {
      read: () => {
        if (callingNode !== undefined) return readDerived(callingNode, node);
        // Keep values cached the same way other engines do: retain lazily at
        // first read (other engines cache forever, pico-js frees unretained
        // nodes), and release at test teardown.
        if (retain === undefined) {
          retain = retainDerivedNode(node) as Retain<unknown>;
          pendingRetains.push(retain);
        }
        return readDerivedNode(node);
      },
    };
  },
  effect: (fn) => {
    const node = createDerivedNode((current) => {
      const prev = callingNode;
      callingNode = current;
      try {
        fn();
      } finally {
        callingNode = prev;
      }
      // A retained node with an onChange is "observed": it recomputes in the
      // flush of the outermost batch, which is what makes the effect rerun.
      // The constant value never triggers onChange, but the computation itself
      // runs on every recompute, matching "effect" semantics.
      return 0;
    });
    const retain = retainDerivedNode(node, () => {});
    pendingRetains.push(retain as Retain<unknown>);
  },
  withBatch: (fn) => {
    startWriteBatch();
    try {
      fn();
    } finally {
      endWriteBatch();
    }
  },
  withBuild: (fn) => {
    retainCleanup(() => {
      const retains = pendingRetains.splice(0);
      for (const r of retains) releaseRetain(r);
      disposeAll();
    });
    return fn();
  },
};
