import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { Window } from "happy-dom";
import { mountUi } from "./helpers/ui.jsx";
import { installOfflineCache } from "./helpers/offline-cache.js";
import { createPrismResourceCache, fetchCachedPrismResource, PRISM_CACHE_NAME } from "../src/offline/prism-resource-cache.js";
import { createCareerResourcePreparation } from "../src/ui/lobby/career-resources.js";
import { createMahjongLobbyMenu } from "../src/ui/lobby/lobby-menu-controller.js";
import { createCareerStore } from "../src/storage/career-store.js";
import { prismPackage } from "../build/vite/plugins/prism-package.js";

function fixture(t) {
  const installed = installOfflineCache(t);
  const bytes = [new Uint8Array([1, 2, 3]), new TextEncoder().encode("export const ready = true;")];
  const resources = ["/ai/prism-v760/weights.bin", "/assets/inference-test.js"].map((url, index) => ({ url, bytes: bytes[index].length,
    sha256: createHash("sha256").update(bytes[index]).digest("hex") }));
  const manifest = { version: 1, model: "epsilon-prism-v760", resources };
  const requests = [];
  let failResource = "", offline = false;
  const store = createPrismResourceCache({ baseUrl: "https://game.example/", cacheStorage: installed.caches,
    async fetchImpl(url, options) {
      requests.push({ url, options });
      if (offline) throw new Error("offline");
      if (url.endsWith("package.json")) return Response.json(manifest);
      if (url === failResource) throw new Error("network failed");
      const index = resources.findIndex((resource) => new URL(resource.url, "https://game.example").href === url);
      return new Response(bytes[index], { headers: { "Content-Type": index ? "text/javascript" : "application/octet-stream" } });
    },
  });
  return { ...installed, store, requests, manifest, resources,
    setFailure: (url) => { failResource = url; }, setOffline: () => { offline = true; } };
}

test("checking download size fetches only metadata; verified data and inference modules are reused offline", async (t) => {
  const f = fixture(t);
  const first = await f.store.status();
  assert.equal(first.bytes, f.resources.reduce((sum, entry) => sum + entry.bytes, 0));
  assert.equal(f.requests.length, 1, "no model or module download before consent");
  const progress = [];
  await f.store.download(first, { onProgress: (value) => progress.push(value) });
  assert.equal((await f.store.status()).bytes, 0);
  assert.equal(progress.at(-1).loaded, first.bytes);
  assert.equal(f.requests[1].options.headers["X-Playweft-AI-Download"], "1");
  f.setOffline();
  assert.equal((await f.store.status()).missing.length, 0);
  const cached = await fetchCachedPrismResource("https://game.example/ai/prism-v760/weights.bin", () => assert.fail("no inference network request"));
  assert.deepEqual(new Uint8Array(await cached.arrayBuffer()), new Uint8Array([1, 2, 3]));
  const cache = await f.caches.open(PRISM_CACHE_NAME);
  await cache.delete("https://game.example/assets/inference-test.js");
  const missing = await f.store.status();
  assert.equal(missing.bytes, f.resources[1].bytes, "evicted entries cannot masquerade as a complete package");
});

test("interrupted downloads retain completed files and retry only missing bytes", async (t) => {
  const f = fixture(t);
  f.setFailure("https://game.example/assets/inference-test.js");
  await assert.rejects(f.store.download(await f.store.status()), /network failed/);
  assert.equal((await f.store.status()).bytes, f.resources[1].bytes);
  f.setFailure("");
  f.requests.length = 0;
  await f.store.download(await f.store.status());
  assert.deepEqual(f.requests.filter(({ url }) => !url.endsWith("package.json")).map(({ url }) => url), ["https://game.example/assets/inference-test.js"]);
});

test("existing full-game offline downloads are verified and reused before prompting for missing traffic", async (t) => {
  const f = fixture(t);
  const previous = await f.caches.open("playweft-offline:mahjong:old-build");
  await previous.put("https://game.example/ai/prism-v760/weights.bin", new Response(new Uint8Array([1, 2, 3])));
  await previous.put("https://game.example/assets/inference-test.js", new Response("outdated code"));
  const state = await f.store.status();
  assert.equal(state.bytes, f.resources[1].bytes);
  assert.equal(f.requests.length, 1);
  const cached = await fetchCachedPrismResource("https://game.example/ai/prism-v760/weights.bin", assert.fail);
  assert.deepEqual(new Uint8Array(await cached.arrayBuffer()), new Uint8Array([1, 2, 3]));
});

test("cancelling while bytes arrive does not cache an incomplete model", async (t) => {
  const f = fixture(t);
  const controller = new AbortController();
  await assert.rejects(f.store.download(await f.store.status(), {
    signal: controller.signal, onProgress: () => controller.abort(),
  }), { name: "AbortError" });
  assert.equal((await f.store.status()).missing.length, 2);
});

test("corrupt downloads never become usable cache entries and content changes invalidate only affected resources", async (t) => {
  const f = fixture(t);
  f.resources[0].sha256 = "0".repeat(64);
  await assert.rejects(f.store.download(await f.store.status()), /校验失败/);
  assert.equal((await f.store.status()).missing.length, 2);
  f.resources[0].sha256 = createHash("sha256").update(new Uint8Array([1, 2, 3])).digest("hex");
  await f.store.download(await f.store.status());
  f.resources[1].sha256 = "1".repeat(64);
  assert.equal((await f.store.status()).bytes, f.resources[1].bytes);
});

test("aborted downloads preserve no partial file and resource manifests cannot cache a foreign origin", async (t) => {
  const f = fixture(t);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(f.store.download(await f.store.status(), { signal: controller.signal }), { name: "AbortError" });
  assert.equal((await f.store.status()).missing.length, 2);
  const invalid = createPrismResourceCache({ baseUrl: "https://game.example/", cacheStorage: f.caches,
    fetchImpl: async () => Response.json({ ...f.manifest, resources: [{ ...f.resources[0], url: "https://foreign.example/model.bin" }] }) });
  await assert.rejects(invalid.status(), /清单无效/);
});

test("career entry asks the requested module question, respects cancellation and skips prompts for complete resources", async () => {
  const messages = [], downloads = [];
  let missing = true, accepted = false, enabled = 0;
  const preparation = createCareerResourcePreparation({ window: { navigator: { gpu: {} } },
    confirm(message) { messages.push(message); return accepted; },
    createCache: () => ({ status: async () => ({ missing: missing ? [1] : [], bytes: 7950001 }),
      download: async (...args) => { downloads.push(args); missing = false; } }),
    enableModules: async () => { enabled++; },
  });
  assert.equal(await preparation.prepare(), false);
  assert.match(messages[0], /^模块将占用约 8\.0 MB 的下载流量和本地存储空间，是否继续？$/);
  assert.equal(downloads.length, 0);
  accepted = true;
  assert.equal(await preparation.prepare(), true);
  assert.equal(downloads.length, 1);
  assert.equal(await preparation.prepare(), true);
  assert.equal(messages.length, 2);
  assert.equal(enabled, 2);
  const fallback = createCareerResourcePreparation({ window: { navigator: {} }, confirm: assert.fail, createCache: assert.fail });
  assert.equal(await fallback.prepare(), true);
});

test("declining a module download keeps the lobby on the home menu without creating a career", async () => {
  const window = new Window();
  mountUi(window.document);
  window.matchMedia = () => ({ matches: true });
  const entries = new Map();
  const store = createCareerStore({ getItem: (key) => entries.get(key) ?? null, setItem: (key, value) => entries.set(key, value) });
  let accepted = false;
  const menu = createMahjongLobbyMenu({ document: window.document, window, careerStore: store, startCareer: assert.fail,
    showError: assert.fail, prepareCareerResources: async () => accepted });
  window.document.querySelector('[data-lobby-target="career"]').click();
  await window.happyDOM.whenAsyncComplete();
  assert.equal(window.document.querySelector("#setup-panel").dataset.lobbyView, "home");
  assert.equal(entries.size, 0);
  accepted = true;
  window.document.querySelector('[data-lobby-target="career"]').click();
  await window.happyDOM.whenAsyncComplete();
  assert.equal(window.document.querySelector("#setup-panel").dataset.lobbyView, "career");
  menu.destroy(); await window.happyDOM.close();
});

test("production resource manifest includes inference modules from multiple workers and honors BASE_PATH", async () => {
  const plugin = prismPackage();
  plugin.configResolved({ root: process.cwd(), base: "/mahjong/" });
  let manifest;
  await plugin.generateBundle.call({ emitFile: ({ source }) => { manifest = JSON.parse(source); } }, {}, {
    "assets/encoder.generated-123.js": { type: "asset", source: "export const encode=()=>{}" },
    "assets/gpu-network-123.js": { type: "asset", source: 'import {helper} from "./helper-123.js";export const run=helper;' },
    "assets/gpu-network-456.js": { type: "asset", source: 'import {helper} from "./helper-123.js";export const run=()=>helper();' },
    "assets/helper-123.js": { type: "asset", source: "export const helper=()=>{}" },
  });
  assert.equal(manifest.resources.length, 7);
  assert.ok(manifest.resources.every(({ url, sha256 }) => url.startsWith("/mahjong/") && sha256.length === 64));
  assert.ok(manifest.resources.some(({ url }) => url.endsWith("helper-123.js")));
  assert.ok(manifest.resources.some(({ url }) => url.endsWith("gpu-network-456.js")));
  assert.ok(manifest.resources.every(({ url }) => !url.endsWith("encoder-source.zip")));
});
