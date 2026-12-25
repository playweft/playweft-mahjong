import { createPrismResourceCache } from "../../offline/prism-resource-cache.js";
import { gameBasePath } from "../../runtime/package-paths.js";
import { t } from "../../i18n/index.js";

export const prismDownloadMegabytes = (bytes) => (Math.ceil(bytes / 100000) / 10).toFixed(1);

export function createCareerResourcePreparation({ window, confirm, onProgress = () => {},
  createCache = () => createPrismResourceCache({
    baseUrl: new URL(gameBasePath(), window.location.href).href,
    cacheStorage: window.caches, fetchImpl: window.fetch.bind(window), crypto: window.crypto,
  }),
}) {
  let controller;
  let preparation;
  let clearing;
  async function prepare(signal, { beforeConfirm = () => {}, onChecking } = {}) {
    const cache = createCache();
    let state;
    onChecking?.(true);
    try {
      state = await cache.status({ signal });
    } finally {
      onChecking?.(false);
    }
    if (signal.aborted) return false;
    if (state.missing.length) {
      await beforeConfirm();
      if (signal.aborted) return false;
      const accepted = await confirm(t("download.confirm", { size: prismDownloadMegabytes(state.bytes) }));
      if (!accepted || signal.aborted) return false;
      onProgress({ loaded: 0, total: state.bytes });
      try {
        await cache.download(state, { signal, onProgress });
      } finally { onProgress(null); }
    }
    return !signal.aborted;
  }
  const resources = {
    prepare(options) {
      if (clearing) return clearing.then(() => resources.prepare(options));
      if (!window.navigator.gpu) {
        if (options?.requirePrism) return Promise.reject(new Error(t("aiResources.required")));
        return Promise.resolve(true);
      }
      if (preparation) return preparation;
      const operation = new AbortController();
      controller = operation;
      preparation = prepare(operation.signal, options).catch((error) => {
        if (operation.signal.aborted || error.name === "AbortError") return false;
        throw error;
      }).finally(() => {
        preparation = undefined;
        controller = undefined;
      });
      return preparation;
    },
    status() {
      // Inspect only this package; opening settings must not silently restore
      // files that the user cleared from another resource cache.
      return createCache().status({ reuseOffline: false });
    },
    clear() {
      if (clearing) return clearing;
      controller?.abort();
      const pending = preparation;
      clearing = (async () => {
        await pending;
        await createCache().clear();
      })().finally(() => { clearing = undefined; });
      return clearing;
    },
    cancel() { controller?.abort(); },
  };
  return resources;
}
