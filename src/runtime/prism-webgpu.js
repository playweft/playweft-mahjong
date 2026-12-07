// SPDX-License-Identifier: GPL-3.0-only
import { gameBasePath } from "./package-paths.js";
import { fetchGameResource } from "../offline/game-offline-cache.js";
import { decompressPrismAsset } from "./prism-binary.js";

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
  loadRuntime = () => import("./prism/gpu-network.js"),
  loadEncoder = () => import("./prism/encoder.generated.js"),
  fetchResource = (url) => fetchGameResource(url, { gameId: "mahjong", mode: resourceMode, policy: resourcePolicy, buildVersion }),
  onUnavailable = (error) => console.warn("Prism WebGPU unavailable; using Lua AI", error),
} = {}) {
  let runtime;
  let failed = false;
  let queue = Promise.resolve();
  let generation = 0;
  const policyId = ++nextPolicyId;
  const seats = new Map();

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

  async function choose(request, version, requestGeneration) {
    if (!enabled || !gpu || failed || requestGeneration !== generation) return null;
    const options = values(request.options);
    // A forced move cannot decline an offered ron: response menus always
    // contain pass as well. No furiten acknowledgement or inference is needed.
    // The next real decision still receives every intervening public event.
    if (options.length === 1) return { actorId: request.actorId, ...options[0], policy: "forced-legal" };
    try {
      const context = await initialize();
      if (!context || requestGeneration !== generation) return null;
      const { encoder, network } = context;
      const history = values(request.events);
      if (!history.length || !options.length) throw new Error("Prism requires public history and legal actions");
      const key = `${policyId}:${request.actorId}`;
      const header = JSON.stringify(history[0]);
      let state = seats.get(key);
      if (!state || state.header !== header || history.length < state.cursor) {
        if (state) encoder.encode(JSON.stringify({ key, close: true }));
        state = { header, cursor: 0 };
        seats.set(key, state);
      }
      if (state.version === version) return state.choice;
      const command = JSON.stringify({
        key, seat: request.seat, events: history.slice(state.cursor), actions: options.map((option) => option.wire),
      });
      const raw = JSON.parse(encoder.encode(command));
      const scores = Array.from(await network.run(raw));
      if (scores.length !== options.length || scores.some((value) => !Number.isFinite(value))) throw new Error("Prism returned invalid action scores");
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
    }
  }

  return {
    get available() { return enabled && Boolean(gpu) && !failed; },
    choose(request, version) {
      const ownGeneration = generation;
      const task = () => choose(request, version, ownGeneration);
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
