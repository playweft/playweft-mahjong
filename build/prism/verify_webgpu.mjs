import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import { gunzipSync } from "node:zlib";
import { chromium } from "playwright-core";
import { createServer } from "vite";

// Requires an installed WebGPU-capable Chrome/Chromium; no browser download.
const candidates = [process.env.PRISM_BROWSER_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"];
let executablePath;
for (const candidate of candidates.filter(Boolean)) {
  try { await access(candidate); executablePath = candidate; break; } catch {}
}
if (!executablePath) throw new Error("Set PRISM_BROWSER_PATH to a WebGPU-capable Chrome executable");
const server = await createServer({ server: { port: 0, host: "127.0.0.1", hmr: false }, plugins: [{
  name: "prism-verification-page",
  configureServer(vite) {
    vite.middlewares.use((request, response, next) => {
      if (request.url !== "/__prism_verify__.html") return next();
      response.setHeader("Content-Type", "text/html");
      response.end("<!doctype html><html><head><meta charset=utf-8></head><body></body></html>");
    });
  },
}] });
let browser;
try {
  await server.listen();
  const port = server.httpServer.address().port;
  const args = ["--enable-unsafe-webgpu"];
  if (process.platform === "darwin") args.push("--use-angle=metal");
  browser = await chromium.launch({ headless: true, executablePath, args });
  const page = await browser.newPage();
  const fallbacks = [];
  page.on("console", (message) => { if (message.text().includes("Prism WebGPU unavailable")) fallbacks.push(message.text()); });
  await page.goto(`http://127.0.0.1:${port}/__prism_verify__.html`);
  const fixtures = JSON.parse(gunzipSync(await readFile(new URL("../../tests/fixtures/prism-v760/reference.json.gz", import.meta.url))));
  const references = fixtures.map(({ name, raw }) => ({ name, raw: Object.fromEntries(Object.entries(raw).filter(([key]) => key !== "CODES")) }));
  const parity = await page.evaluate(async (references) => {
    const { createPrismGpuNetwork } = await import("/src/runtime/prism/gpu-network.js");
    const network = await createPrismGpuNetwork({ metadata: await (await fetch("/ai/prism-v760/weights.json")).json(), binary: await (await fetch("/ai/prism-v760/weights.bin")).arrayBuffer() });
    let maxAbsError = 0;
    let mismatches = 0;
    const best = (scores) => scores.reduce((index, value, next) => value > scores[index] ? next : index, 0);
    try {
      for (const { raw } of references) {
        const scores = Array.from(await network.run(raw));
        maxAbsError = Math.max(maxAbsError, ...scores.map((value, index) => Math.abs(value - raw.SCORES.data[index])));
        if (best(scores) !== best(raw.SCORES.data)) mismatches += 1;
      }
      const raw = references.find(({ name }) => name === "sample-000400").raw;
      const times = [];
      for (let i = 0; i < 110; i += 1) {
        const start = performance.now();
        await network.run(raw);
        if (i >= 10) times.push(performance.now() - start);
      }
      times.sort((a, b) => a - b);
      const adapter = await navigator.gpu.requestAdapter();
      return { samples: references.length, maxAbsError, mismatches, medianMs: times[50], p95Ms: times[95],
        events: raw.EVENT_CATEGORY.shape[0], actions: raw.ACTION_COLUMN.shape[0], adapter: { vendor: adapter.info.vendor, architecture: adapter.info.architecture } };
    } finally { network.close(); }
  }, references);
  assert.equal(parity.mismatches, 0);
  assert.ok(parity.maxAbsError < 1e-4, JSON.stringify(parity));
  const playMatch = async ({ prismPlayerIds, maxSteps = 2000 } = {}) => {
    const { createLocalLuaGame } = await import("/src/runtime/workers/local-game-worker-client.js");
    const game = await createLocalLuaGame({ sourceUrl: "/game.lua", players: [0, 1, 2, 3].map((i) => ({ id: `p${i}` })), playerId: "p0",
      prismPlayerIds,
      randomSeed: "0000000000000000000000003fd62b01", settings: { matchType: "hanchan", initialDealerSeat: 1, canonicalMatchSeats: true } });
    let final;
    let steps = 0;
    try {
      for (; steps < maxSteps; steps += 1) {
        const checkpoint = await game.checkpoint();
        final = checkpoint.state;
        if (final.matchEnded) break;
        if (final.phase === "hand_ended") {
          if (!(await game.action({ type: "next_hand" }, "p0")).result.accepted) throw new Error("Next hand rejected");
          continue;
        }
        if (steps === 32) await game.restoreCheckpoint(checkpoint, "p0");
        if (final.phase === "claiming") {
          const plan = await game.aiClaimDecisions("nobody");
          let version = plan.version;
          const decisions = Object.values(plan.decisions).sort((a, b) => b.priority - a.priority || a.distance - b.distance);
          for (const choice of decisions) {
            const { result } = await game.claimResponse(choice.action, choice.actorId, version);
            if (!result.accepted && !result.skipped) throw new Error("Claim rejected");
            version = result.version;
          }
        } else {
          const choice = await game.aiDecision("nobody");
          if (!(await game.action(choice.action, choice.actorId)).result.accepted) throw new Error("Turn rejected");
        }
      }
      return { steps, matchEnded: final.matchEnded, scores: final.scores, prismPlayerIds: prismPlayerIds ?? "default" };
    } finally { game.close(); }
  };
  const mixed = process.argv.includes("--mixed");
  const match = await page.evaluate(playMatch, { prismPlayerIds: mixed ? ["p1", "p3"] : undefined });
  assert.equal(match.matchEnded, true);
  assert.deepEqual(fallbacks, []);
  let zeroPrism;
  if (mixed) {
    const modelRequests = [];
    const record = (request) => { if (request.url().includes("/ai/prism-v760/") || request.url().includes("encoder.generated")) modelRequests.push(request.url()); };
    page.on("request", record);
    zeroPrism = await page.evaluate(playMatch, { prismPlayerIds: [], maxSteps: 48 });
    page.off("request", record);
    assert.deepEqual(modelRequests, []);
    assert.equal(zeroPrism.steps, 48);
  }
  const speed = process.argv.includes("--compare-lua") ? await page.evaluate(async () => {
    const { createLocalLuaGame } = await import("/src/runtime/local-lua-game.js");
    const { createPrismPolicy } = await import("/src/runtime/prism-webgpu.js");
    const { createNeuralGameAi } = await import("/src/runtime/neural-game-ai.js");
    const game = await createLocalLuaGame({ sourceUrl: "/game.lua", players: [0, 1, 2, 3].map((i) => ({ id: `p${i}` })), playerId: "p0",
      randomSeed: "0000000000000000000000003fd62b01", settings: { matchType: "hanchan", initialDealerSeat: 1, canonicalMatchSeats: true } });
    const policy = createPrismPolicy();
    const neural = createNeuralGameAi(game, policy);
    const samples = { discard: [], forced: [], claiming: [] };
    let optionCount;
    const requests = game.prismRequests;
    game.prismRequests = (...args) => {
      const plan = requests(...args);
      optionCount = Object.values(plan?.requests ?? {})[0]?.options;
      optionCount = Object.values(optionCount ?? {}).length;
      return plan;
    };
    let cold;
    let steps = 0;
    let ended;
    try {
      for (; steps < 2000; steps += 1) {
        const state = game.checkpoint().state;
        ended = state.matchEnded;
        if (ended) break;
        if (state.phase === "hand_ended") { game.action({ type: "next_hand" }, "p0"); continue; }
        const claiming = state.phase === "claiming";
        const lua = () => claiming ? game.aiClaimDecisions("nobody") : game.aiDecision("nobody");
        const prism = () => claiming ? neural.aiClaimDecisions("nobody") : neural.aiDecision("nobody");
        let luaMs;
        let prismMs;
        let decision;
        async function measureLua() { const start = performance.now(); lua(); luaMs = performance.now() - start; }
        async function measurePrism() { const start = performance.now(); decision = await prism(); prismMs = performance.now() - start; }
        if (steps % 2) { await measurePrism(); await measureLua(); }
        else { await measureLua(); await measurePrism(); }
        if (cold === undefined) cold = { luaMs, prismMs };
        else samples[claiming ? "claiming" : optionCount <= 1 ? "forced" : "discard"].push([luaMs, prismMs]);
        if (claiming) {
          let version = decision.version;
          for (const choice of Object.values(decision.decisions).sort((a, b) => b.priority - a.priority || a.distance - b.distance)) {
            const result = game.claimResponse(choice.action, choice.actorId, version);
            if (!result.accepted && !result.skipped) throw new Error("Benchmark claim rejected");
            version = result.version;
          }
        } else if (!game.action(decision.action, decision.actorId).accepted) throw new Error("Benchmark turn rejected");
      }
      const output = { steps, matchEnded: ended, cold, timing: "same positions, alternating measurement order, complete decision without presentation delay" };
      for (const [kind, rows] of Object.entries(samples)) {
        output[kind] = { cases: rows.length };
        for (const [index, name] of [[0, "lua"], [1, "prism"]]) {
          const values = rows.map((row) => row[index]).sort((a, b) => a - b);
          output[kind][name] = { medianMs: values[Math.floor(values.length * .5)], p95Ms: values[Math.floor(values.length * .95)] };
        }
      }
      return output;
    } finally { game.close(); policy.close(); }
  }) : undefined;
  assert.deepEqual(fallbacks, []);
  console.log(JSON.stringify({ parity, match, zeroPrism, speed, fallbacks }, null, 2));
} finally {
  await browser?.close();
  await server.close();
}
