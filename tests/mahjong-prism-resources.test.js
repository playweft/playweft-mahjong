import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { Window } from "happy-dom";
import { uiStateFor } from "../src/ui/shared/state.jsx";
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

test("AI cache inspection and clearing do not restore or delete full-game offline resources", async (t) => {
  const f = fixture(t);
  const previous = await f.caches.open("playweft-offline:mahjong:old-build");
  const url = "https://game.example/ai/prism-v760/weights.bin";
  await previous.put(url, new Response(new Uint8Array([1, 2, 3])));
  assert.equal((await f.store.status({ reuseOffline: false })).missing.length, 2);
  await f.store.download(await f.store.status());
  assert.equal((await f.store.status()).missing.length, 0);
  await f.store.clear();
  assert.equal(await f.caches.has(PRISM_CACHE_NAME), false);
  assert.deepEqual(new Uint8Array(await (await previous.match(url)).arrayBuffer()), new Uint8Array([1, 2, 3]));
  assert.equal((await f.store.status({ reuseOffline: false })).missing.length, 2);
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
  let missing = true, accepted = false;
  const preparation = createCareerResourcePreparation({ window: { navigator: { gpu: {},
    serviceWorker: { register: assert.fail } } },
    confirm(message) { messages.push(message); return accepted; },
    createCache: () => ({ status: async () => ({ missing: missing ? [1] : [], bytes: 7950001 }),
      download: async (...args) => { downloads.push(args); missing = false; } }),
  });
  assert.equal(await preparation.prepare(), false);
  assert.match(messages[0], /^模块将占用约 8\.0 MB 的下载流量和本地存储空间，是否继续？$/);
  assert.equal(downloads.length, 0);
  accepted = true;
  assert.equal(await preparation.prepare(), true);
  assert.equal(downloads.length, 1);
  assert.equal(await preparation.prepare(), true);
  assert.equal(messages.length, 2);
  const fallback = createCareerResourcePreparation({ window: { navigator: {} }, confirm: assert.fail, createCache: assert.fail });
  assert.equal(await fallback.prepare(), true);
  await assert.rejects(fallback.prepare({ requirePrism: true }));
});

test("training checks Prism before navigation and before play, while the room menu bypasses it", async () => {
  const window = new Window();
  const { document } = window;
  mountUi(document);
  window.matchMedia = () => ({ matches: true });
  const checks = [];
  const menu = createMahjongLobbyMenu({ document, window, careerStore: { read: () => null },
    showError: assert.fail, prepareAiResources: async (options) => {
      const career = document.querySelector('[data-lobby-target="career"]');
      assert.equal(career.disabled, false, "training checks must not dim the career button");
      assert.notEqual(career.getAttribute("aria-busy"), "true");
      checks.push(options.requirePrism);
      return checks.length !== 1;
    } });
  const setup = document.querySelector("#setup-panel");
  const openTraining = async () => {
    document.querySelector('[data-lobby-target="training"]').click();
    await window.happyDOM.whenAsyncComplete();
    return setup.dataset.lobbyView;
  };
  assert.equal(await openTraining(), "home");
  assert.equal(await openTraining(), "training");
  assert.equal(await menu.prepareTraining(), true);
  document.querySelector('[data-lobby-page="training"] [data-lobby-target="home"]').click();
  await window.happyDOM.whenAsyncComplete();
  uiStateFor(document).lobby.commit({ room: true });
  assert.equal(await openTraining(), "training");
  assert.deepEqual(checks, [true, true, true]);
  menu.destroy();
  await window.happyDOM.close();
});

test("career navigation and return stay responsive while preparation runs, and starting waits for it", async (t) => {
  const window = new Window();
  mountUi(window.document);
  window.matchMedia = () => ({ matches: true });
  const setTimeout = window.setTimeout.bind(window);
  t.mock.method(window, "setTimeout", (callback, delay, ...args) =>
    setTimeout(callback, delay === 1000 ? 0 : delay, ...args));
  const entries = new Map();
  const store = createCareerStore({ getItem: (key) => entries.get(key) ?? null, setItem: (key, value) => entries.set(key, value) });
  let finishPreparation, preparations = 0, starts = 0;
  const menu = createMahjongLobbyMenu({ document: window.document, window, careerStore: store, startCareer: async (slot) => { starts++; store.activate(slot); },
    showError: assert.fail, prepareAiResources: () => {
      preparations++;
      return new Promise((resolve) => { finishPreparation = resolve; });
    } });
  window.document.querySelector('[data-lobby-target="career"]').click();
  await window.happyDOM.whenAsyncComplete();
  assert.equal(window.document.querySelector("#setup-panel").dataset.lobbyView, "career");
  assert.equal(window.document.querySelector('[data-lobby-target="career"]').disabled, false);
  assert.equal(preparations, 1);
  assert.equal(entries.size, 0);
  window.document.querySelector('[data-lobby-page="career"] [data-lobby-target="home"]').click();
  await window.happyDOM.whenAsyncComplete();
  assert.equal(window.document.querySelector("#setup-panel").dataset.lobbyView, "home");
  finishPreparation(false);
  await window.happyDOM.whenAsyncComplete();
  window.document.querySelector('[data-lobby-target="career"]').click();
  await window.happyDOM.whenAsyncComplete();
  assert.equal(window.document.querySelector("#setup-panel").dataset.lobbyView, "career");
  window.document.querySelector('[data-career-slot="1"]').click();
  await window.happyDOM.whenAsyncComplete();
  window.document.querySelector("#career-opening button").click();
  await window.happyDOM.whenAsyncComplete();
  assert.equal(starts, 0);
  assert.equal(preparations, 2, "start shares the pending entry check");
  finishPreparation(false);
  await window.happyDOM.whenAsyncComplete();
  assert.equal(starts, 0, "declining cannot start a match or create a save");
  assert.equal(entries.size, 0);
  assert.equal(window.document.querySelector("#setup-panel").dataset.lobbyView, "career");
  window.document.querySelector('[data-career-slot="1"]').click();
  await window.happyDOM.whenAsyncComplete();
  window.document.querySelector("#career-opening button").click();
  await window.happyDOM.whenAsyncComplete();
  finishPreparation(true);
  await window.happyDOM.whenAsyncComplete();
  assert.equal(starts, 1);
  window.document.querySelector('[data-career-slot="1"]').click();
  await window.happyDOM.whenAsyncComplete();
  assert.equal(preparations, 4, "later starts recheck resources in case of eviction");
  assert.equal(starts, 1);
  finishPreparation(true);
  await window.happyDOM.whenAsyncComplete();
  assert.equal(starts, 2);
  menu.destroy(); await window.happyDOM.close();
});

test("concurrent resource consumers share one check and cancellation suppresses late download prompts", async () => {
  let finishStatus, checks = 0, confirmations = 0;
  const changes = [];
  const options = { onChecking: (active) => changes.push(active) };
  const preparation = createCareerResourcePreparation({ window: { navigator: { gpu: {} } },
    confirm: () => { confirmations++; return true; },
    createCache: () => ({ status: () => { checks++; return new Promise((resolve) => { finishStatus = resolve; }); }, download: assert.fail }),
  });
  const first = preparation.prepare(options);
  assert.equal(preparation.prepare(options), first);
  assert.equal(checks, 1);
  assert.deepEqual(changes, [true]);
  preparation.cancel();
  finishStatus({ missing: [1], bytes: 10 });
  assert.equal(await first, false);
  assert.equal(confirmations, 0);
  assert.deepEqual(changes, [true, false]);
  const retry = preparation.prepare(options);
  assert.equal(checks, 2);
  finishStatus({ missing: [], bytes: 0 });
  assert.equal(await retry, true);
  assert.deepEqual(changes, [true, false, true, false]);
});

test("the shared busy overlay releases input on a failed resource check", async () => {
  const window = new Window();
  const unmount = mountUi(window.document);
  const overlay = window.document.querySelector(".busy-overlay");
  const view = uiStateFor(window.document).busyOverlay;
  const preparation = createCareerResourcePreparation({
    window: { navigator: { gpu: {} } },
    createCache: () => ({ status() {
      assert.equal(overlay.open, true);
      throw new Error("cache unavailable");
    } }),
  });
  try {
    assert.equal(overlay.open, false);
    await assert.rejects(preparation.prepare({ onChecking: (active) => view.commit({ active }) }), /cache unavailable/);
    assert.equal(overlay.open, false);
  } finally {
    unmount();
    await window.happyDOM.close();
  }
});

test("entry checks resources immediately but waits for the menu before showing confirmation", async () => {
  let checks = 0, confirmations = 0, downloads = 0, showMenu;
  const changes = [];
  const menuVisible = new Promise((resolve) => { showMenu = resolve; });
  const preparation = createCareerResourcePreparation({ window: { navigator: { gpu: {} } },
    confirm: () => { confirmations++; return true; },
    createCache: () => ({ status: async () => { checks++; return { missing: [1], bytes: 10 }; },
      download: async () => { downloads++; } }),
  });
  const ready = preparation.prepare({ beforeConfirm: () => menuVisible, onChecking: (active) => changes.push(active) });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(checks, 1);
  assert.equal(confirmations, 0);
  assert.deepEqual(changes, [true, false], "waiting for the menu must not block input");
  showMenu();
  assert.equal(await ready, true);
  assert.equal(confirmations, 1);
  assert.equal(downloads, 1);
  assert.deepEqual(changes, [true, false]);
});

test("production inference modules are self-contained and their verified manifest honors BASE_PATH", async () => {
  const plugin = prismPackage();
  plugin.configResolved({ root: process.cwd(), base: "/mahjong/" });
  const files = new Map();
  await plugin.generateBundle.call({ emitFile: ({ fileName, source }) => files.set(fileName, source) });
  const manifest = JSON.parse(files.get("ai/prism-v760/package.json"));
  assert.equal(manifest.resources.length, 5);
  assert.ok(manifest.resources.every(({ url, sha256 }) => url.startsWith("/mahjong/") && sha256.length === 64));
  for (const [file, code] of files) {
    if (!file.endsWith(".js")) continue;
    const resource = manifest.resources.find(({ url }) => url === "/mahjong/" + file);
    assert.equal(resource.bytes, Buffer.byteLength(code));
    assert.equal(resource.sha256, createHash("sha256").update(code).digest("hex"));
    const module = await import("data:text/javascript;base64," + Buffer.from(code).toString("base64"));
    if (file.endsWith("network.js")) assert.equal(typeof module.createPrismGpuNetwork, "function");
    else assert.equal(typeof module.initialize, "function");
  }
  assert.ok(manifest.resources.every(({ url }) => !url.endsWith("encoder-source.zip")));
});
