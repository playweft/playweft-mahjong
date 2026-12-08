import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { Window } from "happy-dom";
import { mountUi } from "./helpers/ui.jsx";
import { installOfflineCache } from "./helpers/offline-cache.js";
import { createPrismResourceCache, PRISM_CACHE_NAME } from "../src/offline/prism-resource-cache.js";
import { createCareerResourcePreparation } from "../src/ui/lobby/career-resources.js";
import { createAiResourceController } from "../src/offline/ai-resource-controller.js";

async function until(check) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (check()) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.fail("Expected resource state to update");
}

async function fixture(t, { available = true } = {}) {
  const { caches } = installOfflineCache(t);
  const window = new Window({ url: "https://game.example/" });
  const unmount = mountUi(window.document);
  let controller;
  t.after(() => { controller.destroy(); unmount(); window.happyDOM.abort(); });
  const contents = ["weights", "export const ready=true;"];
  const entries = contents.map((content, index) => ({ url: `https://game.example/ai/prism-v760/${index ? "network.js" : "weights.bin"}`,
    bytes: Buffer.byteLength(content), sha256: createHash("sha256").update(content).digest("hex") }));
  const manifest = { version: 1, model: "epsilon-prism-v760", resources: entries };
  const requests = [], messages = [], errors = [];
  let accepted = true, blocked = "";
  const cache = createPrismResourceCache({ baseUrl: "https://game.example/", cacheStorage: caches,
    async fetchImpl(url, options) {
      requests.push(url);
      if (url.endsWith("package.json")) return Response.json(manifest);
      if (url === blocked) return new Promise((resolve, reject) => {
        if (options.signal.aborted) reject(new DOMException("cancelled", "AbortError"));
        else options.signal.addEventListener("abort", () => reject(new DOMException("cancelled", "AbortError")), { once: true });
      });
      return new Response(contents[entries.findIndex((entry) => entry.url === url)]);
    },
  });
  const confirm = async (message) => { messages.push(message); return accepted; };
  const resources = createCareerResourcePreparation({ window: { navigator: { gpu: available ? {} : undefined } },
    confirm, createCache: () => cache, onProgress: (value) => controller.setProgress(value) });
  const element = window.document.querySelector("#ai-resources");
  controller = createAiResourceController({ element, resources, confirm, showError: (message) => errors.push(message), available });
  await controller.refresh();
  return { controller, resources, cache, caches, entries, requests, messages, errors, element,
    button: element.querySelector("button"), document: window.document,
    setAccepted: (value) => { accepted = value; }, block: (url) => { blocked = url; } };
}

test("AI modules appear in the resource group and reuse download confirmation before clearing only their own cache", async (t) => {
  const f = await fixture(t);
  assert.equal(f.element.closest("ul"), f.document.querySelector("#mahjong-offline-action-button").closest("ul"));
  assert.match(f.button.textContent, /AI 模块下载/);
  assert.equal(f.button.disabled, false);
  await f.controller.handleAction();
  assert.match(f.messages[0], /^模块将占用约/);
  assert.match(f.button.textContent, /已下载/);
  assert.ok(f.button.querySelector('[data-lucide="trash-2"]'));
  const fullGame = await f.caches.open("playweft-offline:mahjong:keep");
  await fullGame.put("/index.html", new Response("offline game"));
  f.setAccepted(false);
  await f.controller.handleAction();
  assert.match(f.button.textContent, /已下载/);
  f.setAccepted(true);
  await f.controller.handleAction();
  assert.match(f.messages.at(-1), /^清理 AI 模块/);
  assert.match(f.button.textContent, /下载/);
  assert.equal(await (await f.caches.open(PRISM_CACHE_NAME)).match(f.entries[0].url), undefined);
  assert.equal(await (await fullGame.match("/index.html")).text(), "offline game");
  assert.deepEqual(f.errors, []);
});

test("an evicted file becomes a repair action and retries only missing resources", async (t) => {
  const f = await fixture(t);
  await f.controller.handleAction();
  await (await f.caches.open(PRISM_CACHE_NAME)).delete(f.entries[1].url);
  await f.controller.refresh();
  assert.match(f.button.textContent, /补齐/);
  f.requests.length = 0;
  await f.controller.handleAction();
  assert.deepEqual(f.requests.filter((url) => !url.endsWith("package.json")), [f.entries[1].url]);
  assert.match(f.button.textContent, /已下载/);
});

test("cancelled downloads preserve completed files and restore the repair action", async (t) => {
  const f = await fixture(t);
  f.block(f.entries[1].url);
  const downloading = f.controller.handleAction();
  await until(() => f.requests.includes(f.entries[1].url));
  assert.equal(f.button.disabled, true);
  f.resources.cancel();
  await downloading;
  assert.match(f.button.textContent, /补齐/);
  assert.equal(f.button.disabled, false);
  f.block("");
  f.requests.length = 0;
  await f.controller.handleAction();
  assert.deepEqual(f.requests.filter((url) => !url.endsWith("package.json")), [f.entries[1].url]);
  assert.deepEqual(f.errors, []);
});

test("career and settings share an external download and its completion refreshes the resource row", async (t) => {
  const f = await fixture(t);
  f.block(f.entries[0].url);
  const first = f.resources.prepare();
  assert.equal(f.resources.prepare(), first);
  await until(() => f.requests.includes(f.entries[0].url));
  assert.match(f.button.textContent, /下载中/);
  assert.equal(f.button.disabled, true);
  f.resources.cancel();
  await first;
  await until(() => !f.button.disabled);
  assert.equal(f.messages.length, 1);
  assert.deepEqual(f.errors, []);
});

test("unsupported devices can clear existing modules without offering a download", async (t) => {
  const f = await fixture(t, { available: false });
  assert.match(f.button.textContent, /不可用/);
  assert.equal(f.button.disabled, true);
  await f.cache.download(await f.cache.status());
  await f.controller.refresh();
  assert.match(f.button.textContent, /已下载/);
  assert.equal(f.button.disabled, false);
  await f.controller.handleAction();
  assert.match(f.button.textContent, /不可用/);
  assert.equal(f.button.disabled, true);
});

test("clearing cancels an active shared download and later preparation waits for deletion", async (t) => {
  const f = await fixture(t);
  f.block(f.entries[0].url);
  const downloading = f.resources.prepare();
  await until(() => f.requests.includes(f.entries[0].url));
  const clearing = f.resources.clear();
  f.block("");
  const retry = f.resources.prepare();
  assert.equal(await downloading, false);
  await clearing;
  assert.equal(await retry, true);
  await until(() => !f.button.disabled);
  assert.match(f.button.textContent, /已下载/);
  assert.equal((await f.resources.status()).missing.length, 0);
});
