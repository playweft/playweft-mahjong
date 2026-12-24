// SPDX-License-Identifier: GPL-3.0-only
import { gameBasePath } from "./package-paths.js";
import { fetchGameResource } from "../offline/game-offline-cache.js";
import { decompressPrismAsset } from "./prism-binary.js";
import { fetchCachedPrismResource } from "../offline/prism-resource-cache.js";
import { importPrismModule } from "./prism-module.js";

const values = (table) => Array.isArray(table) ? table : Object.values(table ?? {});
let nextPolicyId = 0;

/** One worker-owned session. No concealed opponent data crosses this boundary. */
export function createPrismPolicy({
  enabled = true,
  gpu = globalThis.navigator?.gpu,
  baseUrl = `${gameBasePath()}ai/prism-v760/`,
  resourceMode,
  resourcePolicy,
  buildVersion,
  loadRuntime = () => importPrismModule(baseUrl + "network.js", fetchResource),
  loadEncoder = () => importPrismModule(baseUrl + "encoder.js", fetchResource),
  fetchResource = (url) => fetchCachedPrismResource(url,
    (url) => fetchGameResource(url, { gameId: "mahjong", mode: resourceMode, policy: resourcePolicy, buildVersion })),
  onUnavailable = (error) => console.warn("Prism WebGPU unavailable", error),
} = {}) {
  let runtime;
  let failed = false;
  let queue = Promise.resolve();
  let generation = 0;
  const policyId = ++nextPolicyId;
  const seats = new Map();
  let reviewId = 0;

  async function bytes(file) {
    const response = await fetchResource(baseUrl + file);
    if (!response.ok) throw new Error(`Unable to load Prism ${file} (${response.status})`);
    return response.arrayBuffer();
  }

  async function initialize() {
    if (!enabled || !gpu || failed) return null;
    if (!runtime) {
      runtime = (async () => {
        const [{ createPrismGpuNetwork }, encoder, metadataBytes, binary, compressed] = await Promise.all([
          loadRuntime(), loadEncoder(), bytes("weights.json"), bytes("weights.bin"), bytes("hand-shape-v4.bin.gz"),
        ]);
        const table = await decompressPrismAsset(compressed);
        encoder.initialize(new Int8Array(table));
        const metadata = JSON.parse(new TextDecoder().decode(metadataBytes));
        const network = await createPrismGpuNetwork({ metadata, binary, gpu });
        return { encoder, network };
      })();
    }
    return runtime;
  }

  async function choose(request, version, requestGeneration, review = false) {
    if (!enabled || !gpu || failed || requestGeneration !== generation) return null;
    const options = values(request.options);
    // A forced move cannot decline an offered ron: response menus always
    // contain pass as well. No furiten acknowledgement or inference is needed.
    // The next real decision still receives every intervening public event.
    if (options.length === 1) return review ? { scores: [0] } : { actorId: request.actorId, ...options[0], policy: "forced-legal" };
    let reviewContext;
    let reviewKey;
    try {
      const context = await initialize();
      if (!context || requestGeneration !== generation) return null;
      const { encoder, network } = context;
      const history = values(request.events);
      if (!history.length || !options.length) throw new Error("Prism requires public history and legal actions");
      const key = review ? `${policyId}:review:${++reviewId}` : `${policyId}:${request.actorId}`;
      if (review) { reviewContext = context; reviewKey = key; }
      const header = JSON.stringify(history[0]);
      let state = review ? { header, cursor: 0 } : seats.get(key);
      if (!state || state.header !== header || history.length < state.cursor) {
        if (state) encoder.encode(JSON.stringify({ key, close: true }));
        state = { header, cursor: 0 };
        seats.set(key, state);
      }
      if (!review && state.version === version) return state.choice;
      const command = JSON.stringify({
        key, seat: request.seat, events: history.slice(state.cursor), actions: options.map((option) => option.wire),
        ...(review ? { furiten: request.furiten === true } : {}),
      });
      const raw = JSON.parse(encoder.encode(command));
      const scores = Array.from(await network.run(raw));
      if (scores.length !== options.length || scores.some((value) => !Number.isFinite(value))) throw new Error("Prism returned invalid action scores");
      if (requestGeneration !== generation) return null;
      // Reviews never accept the recommended action. Each request reconstructs
      // the actual pre-action history and owns a short-lived encoder context.
      if (review) return { scores };
      let best = 0;
      for (let index = 1; index < scores.length; index += 1) if (scores[index] > scores[best]) best = index;
      if (requestGeneration !== generation) return null;
      encoder.accept(command, best);
      state.cursor = history.length;
      state.version = version;
      state.choice = { actorId: request.actorId, ...options[best], policy: "prism-v760-webgpu" };
      return state.choice;
    } catch (error) {
      failed = true;
      const context = runtime ? await runtime.catch(() => null) : null;
      context?.network.close();
      onUnavailable(error);
      return null;
    } finally {
      if (reviewKey) reviewContext.encoder.encode(JSON.stringify({ key: reviewKey, close: true }));
    }
  }

  return {
    async prepare() { return Boolean(await initialize()); },
    get available() { return enabled && Boolean(gpu) && !failed; },
    choose(request, version) {
      const ownGeneration = generation;
      const task = () => choose(request, version, ownGeneration);
      const result = queue.then(task, task);
      queue = result.catch(() => {});
      return result;
    },
    evaluate(request) {
      const ownGeneration = generation;
      const task = () => choose(request, undefined, ownGeneration, true);
      const result = queue.then(task, task);
      queue = result.catch(() => {});
      return result;
    },
    reset() {
      generation += 1;
      const keys = [...seats.keys()];
      seats.clear();
      queue = queue.then(async () => {
        const context = runtime ? await runtime.catch(() => null) : null;
        for (const key of keys) context?.encoder.encode(JSON.stringify({ key, close: true }));
      });
    },
    close() {
      this.reset();
      queue = queue.then(async () => {
        const context = runtime ? await runtime.catch(() => null) : null;
        context?.network.close();
      });
    },
  };
}
