import { createContext } from "preact";
import { useContext, useLayoutEffect, useState } from "preact/hooks";
import { flushSync } from "preact/compat";
import { initialUiState } from "./initial-state.js";

const documents = new WeakMap();
const UiContext = createContext(null);
let commitDepth = 0;

/** Feature models contain data, never component or DOM instances. */
export function createUiState() {
  return Object.fromEntries(Object.entries(initialUiState()).map(([key, initial]) => {
    let snapshot = initial;
    const listeners = new Set();
    const model = {
      getSnapshot: () => snapshot,
      subscribe(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      patch(patch) {
        const changes = typeof patch === "function" ? patch(snapshot) : patch;
        if (!changes || !Object.keys(changes).length) return;
        snapshot = { ...snapshot, ...changes };
        for (const listener of listeners) listener(snapshot);
      },
      // Integration commands that immediately measure/focus DOM commit explicitly.
      commit(patch) { commitUi(() => model.patch(patch)); },
    };
    return [key, model];
  }));
}

/** One state scope per application document, also used by isolated UI fixtures. */
export function uiStateFor(document) {
  if (!document) throw new Error("A UI document is required");
  if (!documents.has(document)) documents.set(document, createUiState());
  return documents.get(document);
}

export function UiStateProvider({ state, children }) {
  return <UiContext.Provider value={state}>{children}</UiContext.Provider>;
}

export function useUiModel(key) {
  const models = useContext(UiContext);
  if (!models?.[key]) throw new Error(`Missing UI state: ${key}`);
  const model = models[key];
  const [snapshot, setSnapshot] = useState(model.getSnapshot);
  useLayoutEffect(() => {
    const unsubscribe = model.subscribe(setSnapshot);
    setSnapshot(model.getSnapshot());
    return unsubscribe;
  }, [model]);
  return [snapshot, model];
}

/** Publish a related group of feature snapshots with one DOM commit. */
export function commitUi(callback) {
  if (commitDepth) return callback();
  return flushSync(() => {
    commitDepth += 1;
    try { return callback(); }
    finally { commitDepth -= 1; }
  });
}
