import { createPrismResourceCache } from "../../offline/prism-resource-cache.js";
import { gameBasePath, siteResourcePath, siteBasePath } from "../../runtime/package-paths.js";
import { t } from "../../i18n/index.js";

export const prismDownloadMegabytes = (bytes) => (Math.ceil(bytes / 100000) / 10).toFixed(1);

async function enableCachedModules(window) {
  const serviceWorker = window.navigator.serviceWorker;
  if (!serviceWorker) throw new Error("浏览器无法离线加载模块，请检查存储权限");
  const registration = await serviceWorker.register(siteResourcePath("sw.js"), { scope: siteBasePath() });
  const installing = registration.installing || registration.waiting;
  if (installing && installing.state !== "activated") {
    await new Promise((resolve, reject) => {
      const finish = (error) => {
        window.clearTimeout(timer);
        installing.removeEventListener("statechange", changed);
        error ? reject(error) : resolve();
      };
      const changed = () => {
        if (installing.state === "activated") finish();
        else if (installing.state === "redundant") finish(new Error("模块加载准备失败，请刷新页面后重试"));
      };
      const timer = window.setTimeout(() => finish(new Error("模块已保存，请刷新页面后重试")), 8000);
      installing.addEventListener("statechange", changed);
      changed();
    });
  }
  if (serviceWorker.controller) return;
  await new Promise((resolve, reject) => {
    const finish = (error) => {
      window.clearTimeout(timer);
      serviceWorker.removeEventListener("controllerchange", changed);
      error ? reject(error) : resolve();
    };
    const changed = () => { if (serviceWorker.controller) finish(); };
    const timer = window.setTimeout(() => finish(new Error("模块已保存，请刷新页面后重试")), 8000);
    serviceWorker.addEventListener("controllerchange", changed);
    changed();
  });
}

export function createCareerResourcePreparation({ window, confirm, onProgress = () => {},
  createCache = () => createPrismResourceCache({
    baseUrl: new URL(gameBasePath(), window.location.href).href,
    cacheStorage: window.caches, fetchImpl: window.fetch.bind(window), crypto: window.crypto,
  }), enableModules = () => enableCachedModules(window),
}) {
  let controller;
  return {
    async prepare() {
      // Devices without neural inference continue using the established Lua
      // fallback, and should not be asked to download unusable resources.
      if (!window.navigator.gpu) return true;
      const cache = createCache();
      const state = await cache.status();
      if (state.missing.length) {
        const accepted = await confirm(t("download.confirm", { size: prismDownloadMegabytes(state.bytes) }));
        if (!accepted) return false;
        controller = new AbortController();
        onProgress({ loaded: 0, total: state.bytes });
        try {
          await cache.download(state, { signal: controller.signal, onProgress });
        } catch (error) {
          if (error.name === "AbortError") return false;
          throw error;
        } finally { controller = undefined; onProgress(null); }
      }
      await enableModules();
      return true;
    },
    cancel() { controller?.abort(); },
  };
}
