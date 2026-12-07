// Generate observations of the target Lua policy. Prism only judges candidates.
import { createServer } from "vite";
import { chromium } from "playwright-core";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { createHash } from "node:crypto";

const root = fileURLToPath(new URL("../../", import.meta.url));
const args = process.argv.slice(2);
const arg = (name, fallback) => { const at = args.indexOf(`--${name}`); return at < 0 ? fallback : args[at + 1]; };
const count = Number(arg("games", 12)), start = Number(arg("start", 0)), workers = Number(arg("workers", 2));
if (![count, start, workers].every(Number.isInteger) || count < 1 || start < 0 || workers < 1) throw new Error("Invalid game range or workers");
const output = resolve(arg("output", ".cache/prism-skill/observations.json"));
await mkdir(resolve(output, ".."), { recursive: true });
const sources = ["src/game/rules/game.lua", "src/runtime/prism-webgpu.js", "src/runtime/prism-lua-bridge.js", "public/ai/prism-v760/weights.bin"];
const hashes = async () => Object.fromEntries(await Promise.all(sources.map(async (path) => [path,
  createHash("sha256").update(await readFile(resolve(root, path))).digest("hex")])));
const before = await hashes(), started = Date.now(), warnings = [];
const server = await createServer({ root, configFile: false, cacheDir: resolve(output, "../vite-cache"), logLevel: "error",
  server: { host: "127.0.0.1", port: 0, hmr: false }, optimizeDeps: { noDiscovery: true, include: ["wasmoon"] },
  plugins: [{ name: "skill-measurement", configureServer(s) {
    s.middlewares.use((request, response, next) => {
      if (request.url !== "/__skill__.html") return next();
      response.setHeader("Content-Type", "text/html"); response.end('<!doctype html><link rel="icon" href="data:,">');
    });
  } }] });
let browser;
try {
  await server.listen();
  browser = await chromium.launch({ ...(process.env.PRISM_BROWSER_PATH ? { executablePath: process.env.PRISM_BROWSER_PATH } : { channel: "chrome" }),
    headless: true, args: ["--enable-unsafe-webgpu", ...(process.platform === "darwin" ? ["--use-angle=metal"] : [])] });
  const rows = (await Promise.all(Array.from({ length: Math.min(workers, count) }, async (_, worker) => {
    const page = await browser.newPage();
    page.on("console", (m) => { if (["error", "warning"].includes(m.type())) warnings.push(m.text()); });
    page.on("pageerror", (e) => warnings.push(e.message));
    await page.exposeFunction("skillProgress", (progress) => console.error(JSON.stringify(progress)));
    await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/__skill__.html`);
    return page.evaluate(async ({ indices }) => {
      const { createLocalLuaGame } = await import("/src/runtime/local-lua-game.js");
      const { createPrismPolicy } = await import("/src/runtime/prism-webgpu.js");
      const { decisionKey } = await import("/src/game/career/evaluate-decision.js");
      const players = Array.from({ length: 4 }, (_, i) => ({ id: `p${i}` })), rows = [];
      const policy = createPrismPolicy({ fetchResource: (url) => fetch(url), onUnavailable: (error) => { throw error; } });
      if (!policy.available) throw new Error("WebGPU unavailable; no fallback measurements allowed");
      const key = (state, actor, action) => {
        const k = decisionKey(state, actor, action);
        if (!k) throw new Error("Missing semantic action key");
        return ["discard", "riichi"].includes(action.type) ? `${k}:${action.tileId === state.drawnTile ? "draw" : "hand"}` : k;
      };
      try {
        for (const index of indices) {
          const seed = (0x6d61686an + BigInt(index) * 11939n).toString(16).padStart(32, "0");
          const game = await createLocalLuaGame({ sourceUrl: "/src/game/rules/game.lua", players, playerId: "p0", randomSeed: seed,
            matchId: `skill-${index}`, settings: { matchType: "hanchan", initialDealerSeat: 1, canonicalMatchSeats: true,
              rules: { multipleRon: true, tripleRonAbort: false, abortiveDraws: true, nagashiMangan: true, pao: true,
                bankruptcy: true, extensions: true, agariYame: true } } });
          const observations = []; let final, steps = 0;
          async function assess(state, action, actorId) {
            const request = game.prismRequest(state, actorId);
            if (!request) throw new Error("Missing Prism request");
            const options = Array.isArray(request.options) ? request.options : Object.values(request.options);
            const keys = options.map((o) => key(state, actorId, o.action)), selectedKey = key(state, actorId, action);
            if (!keys.includes(selectedKey)) throw new Error("Target's chosen action missing from legal menu");
            if (new Set(keys).size === 1) return;
            const evaluated = await policy.evaluate(request), scores = evaluated?.scores;
            if (!Array.isArray(scores) || scores.length !== options.length || scores.some((v) => !Number.isFinite(v))) throw new Error("Invalid Prism values");
            const grouped = new Map();
            keys.forEach((k, i) => grouped.set(k, Math.max(grouped.get(k) ?? -Infinity, scores[i])));
            const unique = [...grouped.keys()], best = Math.max(...grouped.values());
            observations.push({ seat: players.findIndex((p) => p.id === actorId), actorId,
              hand: `${state.roundWind}:${state.handNumber}:${state.honba}:${state.dealerIndex}`, move: state.moveCount,
              kind: action.type, keys: unique, losses: unique.map((k) => best - grouped.get(k)), selected: unique.indexOf(selectedKey) });
          }
          try {
            for (; steps < 2500; steps++) {
              final = game.checkpoint().state;
              if (final.matchEnded) break;
              if (final.phase === "hand_ended") {
                if (!game.action({ type: "next_hand" }, "p0").accepted) throw new Error("Next hand rejected");
              } else if (final.phase === "claiming") {
                const plan = game.aiClaimDecisions("nobody"); let version = plan.version;
                const choices = Object.values(plan.decisions).sort((a, b) => b.priority - a.priority || a.distance - b.distance);
                for (const choice of choices) {
                  const state = game.checkpoint().state, result = game.claimResponse(choice.action, choice.actorId, version);
                  version = result.version;
                  if (!result.accepted && !result.skipped) throw new Error("Claim rejected");
                  if (result.accepted) await assess(state, choice.action, choice.actorId);
                }
              } else {
                const choice = game.aiDecision("nobody");
                if (!choice?.action || !game.action(choice.action, choice.actorId).accepted) throw new Error("Target action rejected");
                await assess(final, choice.action, choice.actorId);
              }
            }
            if (!final?.matchEnded) throw new Error("Match exceeded move cap");
            rows.push({ index, seed, steps, finalScores: final.scores, observations });
            await window.skillProgress({ index, steps, decisions: observations.length });
          } finally { game.close(); policy.reset(); }
        }
      } finally { policy.close(); }
      return rows;
    }, { indices: Array.from({ length: count }, (_, i) => start + i).filter((_, i) => i % Math.min(workers, count) === worker) });
  }))).flat().sort((a, b) => a.index - b.index);
  const after = await hashes();
  if (JSON.stringify(before) !== JSON.stringify(after)) throw new Error("Judgment sources changed during measurement");
  await writeFile(output, JSON.stringify({ purpose: "Actual target-Lua choices; not a calibration position bank", sourceHashes: before,
    sourceUnchanged: true, elapsedSeconds: (Date.now() - started) / 1000, warnings, rows }) + "\n");
  console.log(JSON.stringify({ output, games: rows.length, decisions: rows.reduce((n, r) => n + r.observations.length, 0), warnings }));
} finally { await browser?.close(); await server.close(); }
