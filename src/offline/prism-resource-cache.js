import { gameBasePath } from "../runtime/package-paths.js";

export const PRISM_CACHE_NAME = "playweft-ai:mahjong:prism-v760";
const RESOURCE_REVISION = "X-Playweft-AI-Revision";
const abortError = () => new DOMException("The operation was aborted.", "AbortError");

export function createPrismResourceCache({
  baseUrl = new URL(gameBasePath(), globalThis.location?.href).href,
  cacheStorage = globalThis.caches,
  fetchImpl = globalThis.fetch,
  crypto = globalThis.crypto,
} = {}) {
  const manifestUrl = new URL("ai/prism-v760/package.json", baseUrl).href;
  const base = new URL(baseUrl);
  const revision = (resource) => resource.sha256 || resource.revision;
  async function matchesDigest(bytes, resource) {
    if (bytes.byteLength !== resource.bytes) return false;
    const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    return Array.from(hash, (byte) => byte.toString(16).padStart(2, "0")).join("") === resource.sha256;
  }
  function verifiedResponse(bytes, response, resource) {
    const headers = new Headers(response.headers);
    // Cache contains decoded bytes, even if the server transferred gzip/br.
    headers.delete("Content-Encoding"); headers.delete("Content-Length");
    headers.set(RESOURCE_REVISION, revision(resource));
    return new Response(bytes, { headers });
  }
  function validate(manifest) {
    if (manifest?.version !== 1 || manifest.model !== "epsilon-prism-v760" ||
        !Array.isArray(manifest.resources) || !manifest.resources.length) throw new Error("模块资源清单无效");
    const seen = new Set();
    const resources = manifest.resources.map((resource) => {
      const url = new URL(resource.url, base).href;
      const parsed = new URL(url);
      if (parsed.origin !== base.origin || !parsed.pathname.startsWith(base.pathname) || seen.has(url) ||
          !Number.isSafeInteger(resource.bytes) || resource.bytes <= 0 ||
          !/^[a-f0-9]{64}$/.test(revision(resource)) ||
          (!resource.sha256 && !manifest.development)) throw new Error("模块资源清单无效");
      seen.add(url);
      return { ...resource, url };
    });
    return { ...manifest, resources };
  }
  async function status({ signal, reuseOffline = true } = {}) {
    if (!cacheStorage) throw new Error("浏览器无法保存模块，请检查存储权限");
    const cache = await cacheStorage.open(PRISM_CACHE_NAME);
    let manifest;
    try {
      const response = await fetchImpl(manifestUrl, { cache: "no-cache", signal });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      manifest = await response.json();
    } catch (error) {
      if (signal?.aborted) throw error;
      const cached = await cache.match(manifestUrl);
      if (!cached) throw error;
      manifest = await cached.json();
    }
    manifest = validate(manifest);
    const previousCaches = (reuseOffline ? await cacheStorage.keys() : [])
      .filter((name) => name.startsWith("playweft-offline:mahjong:") || name.startsWith("playweft-runtime:"));
    const missing = [];
    for (const resource of manifest.resources) {
      let response = await cache.match(resource.url);
      if (response?.headers.get(RESOURCE_REVISION) !== revision(resource) && resource.sha256) {
        // An existing full-game offline download may already contain these
        // exact bytes. Verify and reuse it before asking for more traffic.
        for (const name of previousCaches) {
          const previous = await (await cacheStorage.open(name)).match(resource.url);
          if (!previous?.ok) continue;
          const bytes = await previous.arrayBuffer();
          if (!await matchesDigest(bytes, resource)) continue;
          response = verifiedResponse(bytes, previous, resource);
          await cache.put(resource.url, response.clone());
          break;
        }
      }
      if (!response?.ok || response.headers.get(RESOURCE_REVISION) !== revision(resource)) missing.push(resource);
    }
    if (!missing.length) await cache.put(manifestUrl, Response.json(manifest));
    return { manifest, missing, bytes: missing.reduce((total, resource) => total + resource.bytes, 0) };
  }
  async function download(state, { signal, onProgress = () => {} } = {}) {
    const cache = await cacheStorage.open(PRISM_CACHE_NAME);
    await cache.put(manifestUrl, Response.json(state.manifest));
    let loaded = 0;
    for (const resource of state.missing) {
      if (signal?.aborted) throw abortError();
      const response = await fetchImpl(resource.url, { signal, cache: "no-store", headers: { "X-Playweft-AI-Download": "1" } });
      if (!response.ok) throw new Error(`模块下载失败（${response.status}），请重试`);
      const chunks = [];
      let size = 0;
      const reader = response.body?.getReader();
      if (reader) {
        try {
          while (true) {
            if (signal?.aborted) throw abortError();
            const { done, value } = await reader.read();
            if (done) break;
            chunks.push(value); size += value.byteLength;
            if (resource.sha256 && size > resource.bytes) throw new Error("模块校验失败，请重试下载");
            onProgress({ loaded: loaded + size, total: state.bytes });
          }
        } finally { await reader.cancel().catch(() => {}); }
      } else {
        const bytes = new Uint8Array(await response.arrayBuffer());
        chunks.push(bytes); size = bytes.byteLength;
      }
      if (signal?.aborted) throw abortError();
      const bytes = new Uint8Array(size);
      let offset = 0;
      for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
      if (resource.sha256) {
        if (!await matchesDigest(bytes, resource)) throw new Error("模块校验失败，请重试下载");
      }
      await cache.put(resource.url, verifiedResponse(bytes, response, resource));
      loaded += resource.bytes;
      onProgress({ loaded, total: state.bytes });
    }
    await cache.put(manifestUrl, Response.json(state.manifest));
  }
  async function clear() {
    if (!cacheStorage) throw new Error("浏览器无法保存模块，请检查存储权限");
    await cacheStorage.delete(PRISM_CACHE_NAME);
  }
  return { status, download, clear };
}

/** Used by either AI worker, independently of the full-game offline setting. */
export async function fetchCachedPrismResource(url, fallback) {
  try {
    if (await globalThis.caches?.has(PRISM_CACHE_NAME)) {
      const cached = await (await caches.open(PRISM_CACHE_NAME)).match(url);
      if (cached?.ok && cached.headers.has(RESOURCE_REVISION)) return cached;
    }
  } catch { /* Normal inference can still use the existing network/Lua fallback. */ }
  return fallback(url);
}
