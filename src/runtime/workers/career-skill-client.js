import { readBuildContentVersion, readMahjongOfflineSettings } from "../../offline/game-offline-cache.js";

export function estimateCareerContentScore(observations) {
  return runScoreWorker({ observations });
}

export function reestimateReplayScore(record) {
  const buildVersion = readBuildContentVersion();
  const settings = readMahjongOfflineSettings();
  return runScoreWorker({ record, resources: {
    sourceUrl: new URL("./game.lua", window.location.href).href,
    buildVersion, resourcePolicy: settings.policy,
    resourceMode: settings.version === buildVersion ? settings.mode : "none",
  } });
}

function runScoreWorker(payload) {
  const worker = new Worker(new URL("./career-skill-worker.js", import.meta.url), { type: "module" });
  return new Promise((resolve, reject) => {
    const finish = (error, result) => {
      clearTimeout(timer); worker.terminate();
      if (error) reject(error); else resolve(result);
    };
    const timer = setTimeout(() => finish(new Error("Career content score timed out")), 120000);
    worker.addEventListener("message", ({ data }) => finish(data.error ? new Error(data.error) : null, data.result), { once: true });
    worker.addEventListener("error", (event) => finish(new Error(event.message || "Career content score worker failed")), { once: true });
    try { worker.postMessage(payload); } catch (error) { finish(error); }
  });
}
